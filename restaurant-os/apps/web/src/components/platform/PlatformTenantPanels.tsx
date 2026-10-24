import { DialogPresence } from "../../ui/dialog-presence";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CheckCircle2,
  CircleDot,
  Database,
  Gauge,
  Link2,
  ListChecks,
  Plus,
  ReceiptText,
  RefreshCcw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  formatDateTime as formatCanonicalDateTime,
  formatMoney as formatCanonicalMoney,
  parseExplicitInstant,
} from "@restaurant-os/money-core";
import {
  Button,
  ConfirmDialog,
  Input,
  MetricCard,
  Skeleton,
  StatusBadge,
} from "../../ui/components";
import type { StatusInfo, Tone } from "../../ui/status";
import { capabilityLabel } from "../commercial/capability-label";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
import {
  api,
  type CommercialEntitlement,
  type CommercialSubscriptionReactivation,
  type CommercialSubscriptionStatus,
  type IntegrationDataHealth,
  type OnboardingRun,
  type PlatformBillingInvoice,
  type PlatformBillingPayment,
  type TenantScale,
  type TenantScaleTrend,
} from "../../lib/api";
import {
  gateBlockedReasonKey,
  readSubscriptionGate,
} from "../../lib/subscription-gate";
import { platformQueryKeys } from "../../lib/platform-query-keys";
import type { PlatformCommandController } from "./use-platform-command-attempt";
import { PlatformCommandFeedback } from "./PlatformCommandFeedback";
import { usePlatformPanelRead } from "./platform-panel-read";
import { PlatformPanelReadNotice } from "./PlatformPanelReadNotice";
import "./platform-tenant-panels.css";

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

type BaseProps = { token: string; tenantId: string };

export function PlatformTenantPlanPanel({
  token,
  tenantId,
  tenantLabel = tenantId,
  commands,
}: BaseProps & { tenantLabel?: string; commands: PlatformCommandController }) {
  const { t, i18n } = useTranslation();
  const surfaceKey = `plan:${tenantId}`;
  const commandState = commands.getTenantState(tenantId);
  const busy = Boolean(commandState.conflict);
  const [search, setSearch] = useState("");
  const [dismissedReceipt, setDismissedReceipt] = useState<string | null>(null);
  useLayoutEffect(
    () => () => commands.invalidateSurface(surfaceKey),
    [commands, surfaceKey],
  );
  const [editor, setEditor] = useState<
    "assign" | "status" | "override" | "reactivate" | null
  >(null);
  const [pending, setPending] = useState<{
    title: string;
    description: string;
    consequences: string[];
    footnote?: string;
    tone: "primary" | "danger";
    confirmLabel: string;
    attemptId: string;
  } | null>(null);
  const [reactivateUntil, setReactivateUntil] = useState(daysFromNowInput(30));
  const [reactivateReason, setReactivateReason] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [planVersion, setPlanVersion] = useState("");
  const [assignStatus, setAssignStatus] = useState<"TRIAL" | "ACTIVE">(
    "ACTIVE",
  );
  const [periodStart, setPeriodStart] = useState(todayInput());
  const [periodEnd, setPeriodEnd] = useState(daysFromNowInput(30));
  const [trialEnd, setTrialEnd] = useState(daysFromNowInput(14));
  // Tipo do espelho, e nao uma segunda copia da uniao: era a copia que fazia o
  // TypeScript aceitar em silencio um estado que a tela nao sabe desenhar.
  const [nextStatus, setNextStatus] =
    useState<CommercialSubscriptionStatus>("ACTIVE");
  // A carencia agora vai ate a suspensao (D+30), e nao mais ate D+7. O padrao
  // do formulario acompanha, senao o super-admin marca uma carencia que vence
  // antes do primeiro degrau da regua.
  const [graceEnd, setGraceEnd] = useState(daysFromNowInput(30));
  const [capability, setCapability] = useState("");
  const [overrideEnabled, setOverrideEnabled] = useState<
    "unchanged" | "true" | "false"
  >("unchanged");
  const [overrideLimit, setOverrideLimit] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideExpiry, setOverrideExpiry] = useState("");
  const subscription = usePlatformPanelRead(
    useQuery({
      queryKey: platformQueryKeys.subscription(tenantId),
      queryFn: ({ signal }) =>
        api.platformTenantSubscription(token, tenantId, { signal }),
      staleTime: 30_000,
    }),
    platformQueryKeys.subscription(tenantId),
  );
  const usage = usePlatformPanelRead(
    useQuery({
      queryKey: platformQueryKeys.usage(tenantId),
      queryFn: ({ signal }) =>
        api.platformTenantUsage(token, tenantId, { signal }),
      staleTime: 30_000,
    }),
    platformQueryKeys.usage(tenantId),
  );
  const plans = usePlatformPanelRead(
    useQuery({
      queryKey: platformQueryKeys.plans(),
      queryFn: ({ signal }) => api.platformCommercialPlans(token, { signal }),
      staleTime: 5 * 60_000,
    }),
    platformQueryKeys.plans(),
  );
  const latest = commandState.attempts
    .filter(
      (entry) => entry.surfaceKey === surfaceKey && entry.phase !== "review",
    )
    .at(-1);
  const reactivateOutcome =
    latest?.kind === "subscription.reactivate" &&
    latest.phase === "succeeded" &&
    latest.id !== dismissedReceipt
      ? (latest.result ?? null)
      : null;
  const mayCommand =
    commandState.canReview &&
    Boolean(subscription.data) &&
    !subscription.failed &&
    !subscription.isFetching;
  useLayoutEffect(() => {
    if (latest?.phase === "succeeded") {
      setEditor(null);
      setPending(null);
    }
  }, [latest?.id, latest?.phase]);
  useLayoutEffect(() => {
    if (
      pending &&
      !commandState.attempts.some((entry) => entry.id === pending.attemptId)
    ) {
      setPending(null);
      setEditor(null);
    }
  }, [commandState.attempts, pending]);
  useLayoutEffect(() => {
    setEditor(null);
    setPending(null);
    setSearch("");
    setOverrideReason("");
    setReactivateReason("");
  }, [tenantId]);
  function review(
    kind: "assign" | "status" | "reactivate" | "override" | "revoke",
    overrideId?: string,
  ) {
    if (!mayCommand) return null;
    const target = { tenantId };
    switch (kind) {
      case "assign":
        return commands.review("subscription.assign", {
          surfaceKey,
          target,
          body: {
            planCode,
            planVersion: Number(planVersion),
            status: assignStatus,
            startsAt: inputDateIso(periodStart),
            currentPeriodStart: inputDateIso(periodStart),
            currentPeriodEnd: inputDateIso(periodEnd),
            ...(assignStatus === "TRIAL"
              ? { trialEndsAt: inputDateIso(trialEnd) }
              : {}),
          },
        });
      case "status":
        return commands.review("subscription.update", {
          surfaceKey,
          target,
          body: {
            status: nextStatus,
            ...(["PAST_DUE", "LIMITED", "SUSPENSION_SCHEDULED"].includes(
              nextStatus,
            )
              ? { graceEndsAt: inputDateIso(graceEnd) }
              : {}),
            ...(nextStatus === "SUSPENSION_SCHEDULED"
              ? { suspensionScheduledFor: inputDateIso(graceEnd) }
              : {}),
          },
        });
      case "reactivate":
        return commands.review("subscription.reactivate", {
          surfaceKey,
          target,
          body: {
            currentPeriodEnd: inputDateIso(reactivateUntil),
            ...(reactivateReason.trim()
              ? { reason: reactivateReason.trim() }
              : {}),
          },
        });
      case "override":
        return commands.review("override.grant", {
          surfaceKey,
          target,
          body: {
            capability: capability.trim(),
            ...(overrideEnabled === "unchanged"
              ? {}
              : { enabled: overrideEnabled === "true" }),
            ...(overrideLimit.trim() ? { limit: Number(overrideLimit) } : {}),
            reason: overrideReason.trim(),
            ...(overrideExpiry
              ? { expiresAt: inputDateIso(overrideExpiry) }
              : {}),
          },
        });
      case "revoke":
        return overrideId
          ? commands.review("override.revoke", {
              surfaceKey,
              target: { tenantId, overrideId },
              body: undefined,
            })
          : null;
    }
  }
  function closeReview() {
    if (pending) commands.cancelUnsentReview(pending.attemptId);
    setPending(null);
  }
  const refresh = () => {
    void subscription.refetch();
    void usage.refetch();
    void plans.refetch();
  };

  function openAssign() {
    const plan = plans.data?.find(
      (item) => item.isActive && item.versions.length > 0,
    );
    setPlanCode(plan?.code ?? "");
    setPlanVersion(String(plan?.versions[0]?.version ?? ""));
    setAssignStatus("ACTIVE");
    setEditor("assign");
  }
  function openOverride() {
    setCapability(subscription.data?.entitlements[0]?.capability ?? "");
    setOverrideEnabled("unchanged");
    setOverrideLimit("");
    setOverrideReason("");
    setOverrideExpiry("");
    setEditor("override");
  }
  function openReactivate() {
    setReactivateUntil(daysFromNowInput(30));
    setReactivateReason("");
    setDismissedReceipt(latest?.id ?? null);
    setEditor("reactivate");
  }

  if (!subscription.data)
    return (
      <>
        <PlatformCommandFeedback
          commands={commands}
          tenantId={tenantId}
          surfaceKey={surfaceKey}
          onRead={refresh}
        />
        {subscription.loading ? (
          <PanelState text={t("platformPage.tenant.plan.loading")} />
        ) : (
          <PanelError
            text={t(
              subscription.denied
                ? "platformPage.tenant.read.denied"
                : "platformPage.tenant.plan.loadError",
            )}
            onRetry={refresh}
          />
        )}
        <section
          className="pt-panel"
          aria-label={t("platformPage.tenant.plan.resources.usageTitle")}
        >
          <h3>{t("platformPage.tenant.plan.resources.usageTitle")}</h3>
          <PlatformPanelReadNotice query={usage} />
          {usage.data ? (
            <>
              <p>
                {t("platformPage.tenant.plan.resources.window")}:{" "}
                {formatPlatformDate(usage.data.periodStart, i18n.language)} —{" "}
                {formatPlatformDate(usage.data.periodEnd, i18n.language)}
              </p>
              <ul className="pt-entitlement-list">
                {usage.data.metrics.map((metric) => (
                  <li key={metric.metric}>
                    <strong>{capabilityLabel(t, metric.metric)}</strong>
                    <span>
                      {t("commercial.subscription.consumed", {
                        value: metric.consumed,
                      })}{" "}
                      ·{" "}
                      {t("commercial.subscription.reserved", {
                        value: metric.activeReserved,
                      })}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : usage.loading ? (
            <PanelState text={t("platformPage.tenant.plan.loading")} />
          ) : (
            <PanelError
              text={t(
                usage.denied
                  ? "platformPage.tenant.read.denied"
                  : "platformPage.tenant.plan.resources.usageUnavailable",
              )}
              onRetry={() => void usage.refetch()}
            />
          )}
        </section>
      </>
    );

  // A assinatura ADMINISTRAVEL, nao so a efetiva. Ler `subscription` sozinho
  // apagava o cartao e o botao de status justamente quando o portao fechava —
  // o unico estado em que o super-admin precisa dos dois.
  const gate = readSubscriptionGate(subscription.data);
  const current = gate.line;
  // CANCELLED e terminal em SUBSCRIPTION_TRANSITIONS: o editor de status ali so
  // ofereceria CANCELLED->CANCELLED (submit eternamente desabilitado) ou 400.
  // A saida real e reativar (abre assinatura nova) ou atribuir plano.
  const canChangeStatus =
    current !== null && allowedStatuses(current.status).length > 1;
  return (
    <section className="pt-panel" aria-labelledby="pt-plan-title">
      <PanelHead
        kicker={t("platformPage.tenant.plan.kicker")}
        title={t("platformPage.tenant.plan.title")}
        id="pt-plan-title"
        onRefresh={refresh}
        fetching={subscription.isFetching || usage.isFetching}
      />
      <PlatformPanelReadNotice query={subscription} />
      <PlatformCommandFeedback
        commands={commands}
        tenantId={tenantId}
        surfaceKey={surfaceKey}
        onRead={refresh}
      />
      <div
        className="pt-admin-actions"
        aria-label={t("platformPage.tenant.plan.adminActionsAria")}
      >
        <button
          type="button"
          onClick={openAssign}
          disabled={
            !mayCommand || !plans.data || plans.failed || plans.isFetching
          }
        >
          <Plus size={13} /> {t("platformPage.tenant.plan.assign")}
        </button>
        {gate.canReactivate && (
          <button
            type="button"
            className="pt-reactivate"
            onClick={openReactivate}
            disabled={!mayCommand}
          >
            <RotateCcw size={13} /> {t("platformPage.tenant.plan.reactivate")}
          </button>
        )}
        {canChangeStatus && current && (
          <button
            type="button"
            disabled={!mayCommand}
            onClick={() => {
              setNextStatus(current.status);
              setEditor("status");
            }}
          >
            <ShieldCheck size={13} />{" "}
            {t("platformPage.tenant.plan.changeStatus")}
          </button>
        )}
        <button type="button" onClick={openOverride} disabled={!mayCommand}>
          <ShieldAlert size={13} /> {t("platformPage.tenant.plan.newOverride")}
        </button>
        <small>{t("platformPage.tenant.plan.mfaNote")}</small>
      </div>
      {plans.isError && (
        <div className="pt-inline-error" role="alert">
          {t("platformPage.tenant.plan.catalogUnavailable")}
        </div>
      )}
      {reactivateOutcome && (
        <ReactivationOutcome
          outcome={reactivateOutcome}
          locale={i18n.resolvedLanguage ?? i18n.language}
          onDismiss={() => setDismissedReceipt(latest?.id ?? null)}
        />
      )}

      {editor === "assign" && !busy && (
        <form
          className="pt-admin-form"
          onChangeCapture={closeReview}
          onSubmit={(event) => {
            event.preventDefault();
            const chosen = plans.data?.find((item) => item.code === planCode);
            if (
              !chosen ||
              !planVersion ||
              periodEnd <= periodStart ||
              (assignStatus === "TRIAL" && trialEnd <= periodStart)
            )
              return;
            /*
             * A CONSEQUENCIA E O NUMERO, NAO A PERGUNTA.
             *
             * `window.confirm` so cabia a frase inteira num paragrafo unico e
             * nao tinha onde colocar a lista do que muda. Aqui o operador
             * confere item a item contra a tela antes de decidir — e o item
             * que mais importa e o ultimo: atribuir CANCELA a assinatura
             * efetiva anterior, e isso e o que ele nao ve acontecer.
             */
            const attempt = review("assign");
            if (!attempt) return;
            setPending({
              title: t("platformPage.tenant.plan.assign"),
              attemptId: attempt.id,
              description: t("platformPage.tenant.plan.confirmAssign", {
                plan: chosen.name,
                code: planCode,
                version: planVersion,
                status: assignStatus,
                tenant: tenantLabel,
              }),
              consequences: [
                t("platformPage.tenant.plan.consequenceEntitlements", {
                  plan: chosen.name,
                }),
                t("platformPage.tenant.plan.consequencePeriod", {
                  start: periodStart,
                  end: periodEnd,
                }),
                t("platformPage.tenant.plan.consequenceCancelsPrevious"),
              ],
              footnote: t("platformPage.tenant.plan.footnoteAudited"),
              tone: "primary",
              confirmLabel: t("platformPage.tenant.plan.confirmAssignCta"),
            });
          }}
        >
          <AdminFormHead
            title={t("platformPage.tenant.plan.assign")}
            onClose={() => setEditor(null)}
          />
          <label>
            {t("platformPage.tenant.plan.planLabel")}
            <select
              value={planCode}
              onChange={(event) => {
                const code = event.target.value;
                setPlanCode(code);
                setPlanVersion(
                  String(
                    plans.data?.find((item) => item.code === code)?.versions[0]
                      ?.version ?? "",
                  ),
                );
              }}
              required
            >
              <option value="">{t("platformPage.tenant.plan.select")}</option>
              {plans.data
                ?.filter((plan) => plan.isActive)
                .map((plan) => (
                  <option key={plan.id} value={plan.code}>
                    {plan.name} · {plan.code}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("platformPage.tenant.plan.versionLabel")}
            <select
              value={planVersion}
              onChange={(event) => setPlanVersion(event.target.value)}
              required
            >
              <option value="">{t("platformPage.tenant.plan.select")}</option>
              {plans.data
                ?.find((plan) => plan.code === planCode)
                ?.versions.map((version) => (
                  <option key={version.id} value={version.version}>
                    v{version.version} ·{" "}
                    {formatPlatformMoney(
                      version.monthlyPriceCents,
                      version.currency,
                      i18n.resolvedLanguage ?? i18n.language,
                    )}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("platformPage.tenant.plan.statusLabel")}
            <select
              value={assignStatus}
              onChange={(event) =>
                setAssignStatus(event.target.value as "TRIAL" | "ACTIVE")
              }
            >
              <option value="ACTIVE">
                {t("platformPage.tenant.plan.statusActive")}
              </option>
              <option value="TRIAL">
                {t("platformPage.tenant.plan.statusTrial")}
              </option>
            </select>
          </label>
          <label>
            {t("platformPage.tenant.plan.startLabel")}
            <input
              type="date"
              value={periodStart}
              onChange={(event) => setPeriodStart(event.target.value)}
              required
            />
          </label>
          <label>
            {t("platformPage.tenant.plan.periodEndLabel")}
            <input
              type="date"
              value={periodEnd}
              min={periodStart}
              onChange={(event) => setPeriodEnd(event.target.value)}
              required
            />
          </label>
          {assignStatus === "TRIAL" && (
            <label>
              {t("platformPage.tenant.plan.trialEndLabel")}
              <input
                type="date"
                value={trialEnd}
                min={periodStart}
                onChange={(event) => setTrialEnd(event.target.value)}
                required
              />
            </label>
          )}
          <button
            className="pt-sensitive"
            type="submit"
            disabled={!mayCommand || busy || !planCode || !planVersion}
          >
            {busy
              ? t("platformPage.tenant.plan.assigning")
              : t("platformPage.tenant.plan.confirmAssignCta")}
          </button>
        </form>
      )}

      {editor === "reactivate" && current && !busy && (
        <form
          className="pt-admin-form"
          onChangeCapture={closeReview}
          onSubmit={(event) => {
            event.preventDefault();
            if (reactivateUntil <= todayInput()) return;
            // Reabrir uma CANCELADA nao mexe na antiga: o servidor cria uma
            // assinatura nova a partir do mesmo plano. Confirmar sem dizer isso
            // seria esconder do operador o que ele esta autorizando.
            const message = gate.repairable
              ? t("platformPage.tenant.plan.confirmReactivate", {
                  tenant: tenantLabel,
                  plan: current.planCode,
                  until: formatPlatformDate(
                    inputDateIso(reactivateUntil),
                    i18n.resolvedLanguage ?? i18n.language,
                  ),
                })
              : t("platformPage.tenant.plan.confirmReactivateNew", {
                  tenant: tenantLabel,
                  plan: current.planCode,
                  until: formatPlatformDate(
                    inputDateIso(reactivateUntil),
                    i18n.resolvedLanguage ?? i18n.language,
                  ),
                });
            const attempt = review("reactivate");
            if (!attempt) return;
            setPending({
              title: t("platformPage.tenant.plan.reactivate"),
              attemptId: attempt.id,
              description: message,
              /*
               * Reabrir uma CANCELADA nao mexe na antiga: o servidor abre uma
               * assinatura nova. As duas consequencias sao diferentes o
               * bastante para nao caberem na mesma frase, entao a lista muda
               * junto com `repairable`.
               */
              consequences: gate.repairable
                ? [
                    t("platformPage.tenant.plan.consequenceAccessBack", {
                      until: formatPlatformDate(
                        inputDateIso(reactivateUntil),
                        i18n.resolvedLanguage ?? i18n.language,
                      ),
                    }),
                    t("platformPage.tenant.plan.consequenceSameSubscription"),
                  ]
                : [
                    t("platformPage.tenant.plan.consequenceAccessBack", {
                      until: formatPlatformDate(
                        inputDateIso(reactivateUntil),
                        i18n.resolvedLanguage ?? i18n.language,
                      ),
                    }),
                    t("platformPage.tenant.plan.consequenceNewSubscription"),
                    t("platformPage.tenant.plan.consequenceOldIsHistory"),
                  ],
              footnote: t("platformPage.tenant.plan.footnoteAudited"),
              tone: "primary",
              confirmLabel: t("platformPage.tenant.plan.confirmReactivateCta"),
            });
          }}
        >
          <AdminFormHead
            title={t("platformPage.tenant.plan.reactivate")}
            onClose={() => setEditor(null)}
          />
          <p className="pt-form-note">
            {t("platformPage.tenant.plan.reactivateNote")}
          </p>
          <label>
            {t("platformPage.tenant.plan.reactivateUntilLabel")}
            <input
              type="date"
              value={reactivateUntil}
              min={daysFromNowInput(1)}
              onChange={(event) => setReactivateUntil(event.target.value)}
              required
            />
          </label>
          <label className="is-wide">
            {t("platformPage.tenant.plan.reactivateReasonLabel")}
            <textarea
              value={reactivateReason}
              maxLength={500}
              onChange={(event) => setReactivateReason(event.target.value)}
            />
          </label>
          <button
            className="pt-sensitive"
            type="submit"
            disabled={!mayCommand || busy || reactivateUntil <= todayInput()}
          >
            {busy
              ? t("platformPage.tenant.plan.reactivating")
              : t("platformPage.tenant.plan.confirmReactivateCta")}
          </button>
        </form>
      )}

      {editor === "status" && current && !busy && (
        <form
          className="pt-admin-form"
          onChangeCapture={closeReview}
          onSubmit={(event) => {
            event.preventDefault();
            /*
             * O MESMO CONTROLE TEM DUAS CARAS, e o tom precisa segui-las.
             *
             * Mover para ACTIVE devolve acesso; mover para SUSPENDED ou
             * CANCELLED FECHA O PDV de um restaurante que esta trabalhando
             * agora. Pintar as duas com o mesmo botao azul e o que faz alguem
             * clicar em "suspender" sem sentir o peso.
             */
            const closesTheDoor =
              nextStatus === "SUSPENDED" || nextStatus === "CANCELLED";
            const attempt = review("status");
            if (!attempt) return;
            setPending({
              title: t("platformPage.tenant.plan.changeStatus"),
              attemptId: attempt.id,
              description: t("platformPage.tenant.plan.confirmStatusChange", {
                plan: current.planCode,
                tenant: tenantLabel,
                from: subscriptionStatus(t, current.status),
                to: subscriptionStatus(t, nextStatus),
              }),
              consequences: closesTheDoor
                ? [
                    t("platformPage.tenant.plan.consequenceClosesPos", {
                      tenant: tenantLabel,
                    }),
                    t("platformPage.tenant.plan.consequenceOpenShiftsStay"),
                    nextStatus === "CANCELLED"
                      ? t("platformPage.tenant.plan.consequenceCancelTerminal")
                      : t(
                          "platformPage.tenant.plan.consequenceSuspendReversible",
                        ),
                  ]
                : [
                    t("platformPage.tenant.plan.consequenceStatusOnly", {
                      to: subscriptionStatus(t, nextStatus),
                    }),
                    t("platformPage.tenant.plan.consequenceGateFollows"),
                  ],
              footnote: t("platformPage.tenant.plan.footnoteAudited"),
              tone: closesTheDoor ? "danger" : "primary",
              confirmLabel: t("platformPage.tenant.plan.confirmChangeCta"),
            });
          }}
        >
          <AdminFormHead
            title={t("platformPage.tenant.plan.changeStatus")}
            onClose={() => setEditor(null)}
          />
          <label>
            {t("platformPage.tenant.plan.newStatusLabel")}
            <select
              value={nextStatus}
              onChange={(event) =>
                setNextStatus(event.target.value as typeof nextStatus)
              }
            >
              {allowedStatuses(current.status).map((status) => (
                <option key={status} value={status}>
                  {subscriptionStatus(t, status)}
                </option>
              ))}
            </select>
          </label>
          {["PAST_DUE", "LIMITED", "SUSPENSION_SCHEDULED"].includes(
            nextStatus,
          ) && (
            <label>
              {t("platformPage.tenant.plan.graceEndLabel")}
              <input
                type="date"
                value={graceEnd}
                min={todayInput()}
                onChange={(event) => setGraceEnd(event.target.value)}
                required
              />
            </label>
          )}
          <button
            className="pt-sensitive"
            type="submit"
            disabled={!mayCommand || busy || nextStatus === current.status}
          >
            {busy
              ? t("platformPage.tenant.plan.updating")
              : t("platformPage.tenant.plan.confirmChangeCta")}
          </button>
        </form>
      )}

      {editor === "override" && !busy && (
        <form
          className="pt-admin-form"
          onChangeCapture={closeReview}
          onSubmit={(event) => {
            event.preventDefault();
            if (
              (!overrideLimit.trim() && overrideEnabled === "unchanged") ||
              overrideReason.trim().length < 3
            )
              return;
            const change = [
              overrideEnabled !== "unchanged"
                ? `enabled=${overrideEnabled}`
                : "",
              overrideLimit.trim() ? `limit=${overrideLimit}` : "",
            ]
              .filter(Boolean)
              .join(", ");
            const attempt = review("override");
            if (!attempt) return;
            setPending({
              title: t("platformPage.tenant.plan.newOverride"),
              attemptId: attempt.id,
              description: t("platformPage.tenant.plan.confirmGrantOverride", {
                capability,
                change,
                tenant: tenantLabel,
                reason: overrideReason.trim(),
              }),
              consequences: [
                t("platformPage.tenant.plan.consequenceOverrideBeatsPlan", {
                  capability,
                }),
                overrideExpiry
                  ? t("platformPage.tenant.plan.consequenceOverrideExpires", {
                      date: overrideExpiry,
                    })
                  : t("platformPage.tenant.plan.consequenceOverrideForever"),
              ],
              footnote: t("platformPage.tenant.plan.footnoteAudited"),
              tone: "primary",
              confirmLabel: t("platformPage.tenant.plan.confirmOverrideCta"),
            });
          }}
        >
          <AdminFormHead
            title={t("platformPage.tenant.plan.newOverride")}
            onClose={() => setEditor(null)}
          />
          <label>
            {t("platformPage.tenant.plan.capabilityLabel")}
            <input
              list="pt-capabilities"
              value={capability}
              onChange={(event) => setCapability(event.target.value)}
              pattern="[a-z][a-z0-9_.-]{2,120}"
              required
            />
            <datalist id="pt-capabilities">
              {subscription.data.entitlements.map((item) => (
                <option key={item.capability} value={item.capability} />
              ))}
            </datalist>
          </label>
          <label>
            {t("platformPage.tenant.plan.availabilityLabel")}
            <select
              value={overrideEnabled}
              onChange={(event) =>
                setOverrideEnabled(event.target.value as typeof overrideEnabled)
              }
            >
              <option value="unchanged">
                {t("platformPage.tenant.plan.unchanged")}
              </option>
              <option value="true">
                {t("platformPage.tenant.plan.enable")}
              </option>
              <option value="false">
                {t("platformPage.tenant.plan.disable")}
              </option>
            </select>
          </label>
          <label>
            {t("platformPage.tenant.plan.optionalLimitLabel")}
            <input
              type="number"
              min="0"
              step="1"
              value={overrideLimit}
              onChange={(event) => setOverrideLimit(event.target.value)}
            />
          </label>
          <label>
            {t("platformPage.tenant.plan.optionalExpiryLabel")}
            <input
              type="date"
              min={daysFromNowInput(1)}
              value={overrideExpiry}
              onChange={(event) => setOverrideExpiry(event.target.value)}
            />
          </label>
          <label className="is-wide">
            {t("platformPage.tenant.plan.reasonLabel")}
            <textarea
              value={overrideReason}
              minLength={3}
              maxLength={500}
              onChange={(event) => setOverrideReason(event.target.value)}
              required
            />
          </label>
          <button
            className="pt-sensitive"
            type="submit"
            disabled={
              !mayCommand ||
              busy ||
              !capability.trim() ||
              overrideReason.trim().length < 3 ||
              (!overrideLimit.trim() && overrideEnabled === "unchanged")
            }
          >
            {busy
              ? t("platformPage.tenant.plan.granting")
              : t("platformPage.tenant.plan.confirmOverrideCta")}
          </button>
        </form>
      )}
      {current ? (
        <div
          className={`pt-plan-card is-${current.status.toLowerCase()}${gate.open ? "" : " is-gate-closed"}`}
        >
          <div>
            {/* Chamar de "efetivo" um plano cujo portao esta fechado seria a
                mesma mentira que apagava a conta da tela. */}
            <span>
              {gate.open
                ? t("platformPage.tenant.plan.effectivePlan")
                : t("platformPage.tenant.plan.contractedPlan")}
            </span>
            <strong>{current.planCode}</strong>
          </div>
          <span className="pt-chip">
            {subscriptionStatus(t, current.status)}
          </span>
          <small>
            {formatPlatformDate(
              current.periodStart,
              i18n.resolvedLanguage ?? i18n.language,
            )}{" "}
            —{" "}
            {formatPlatformDate(
              current.periodEnd,
              i18n.resolvedLanguage ?? i18n.language,
            )}
          </small>
          {!gate.open && (
            <p className="pt-gate-reason" role="status">
              {t(gateBlockedReasonKey(gate.state, gate.blockedAt), {
                date: gate.blockedAt
                  ? formatPlatformDate(
                      gate.blockedAt,
                      i18n.resolvedLanguage ?? i18n.language,
                    )
                  : "",
              })}
            </p>
          )}
        </div>
      ) : (
        <div className="pt-empty">
          <ShieldAlert size={20} />
          <span>
            <strong>{t("platformPage.tenant.plan.noSubscriptionTitle")}</strong>
            {t("platformPage.tenant.plan.noSubscriptionBody")}
          </span>
        </div>
      )}

      <TenantScaleCard scale={subscription.data.scale ?? null} />

      <section
        className="pt-entitlements"
        aria-label={t("platformPage.tenant.plan.resources.title")}
      >
        <div className="pt-resource-search">
          <Input
            label={t("platformPage.tenant.plan.resources.search")}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <PlatformPanelReadNotice query={usage} />
        {!usage.data &&
          (usage.loading ? (
            <PanelState text={t("platformPage.tenant.plan.loading")} />
          ) : (
            <PanelError
              text={t(
                usage.denied
                  ? "platformPage.tenant.read.denied"
                  : "platformPage.tenant.plan.resources.usageUnavailable",
              )}
              onRetry={() => void usage.refetch()}
            />
          ))}
        <p>{t("platformPage.tenant.plan.resources.operationUnknown")}</p>
        <ul className="pt-entitlement-list">
          {subscription.data.entitlements
            .filter((entry) =>
              `${capabilityLabel(t, entry.capability)} ${entry.capability}`
                .toLocaleLowerCase()
                .includes(search.toLocaleLowerCase()),
            )
            .map((entitlement) => (
              <li key={entitlement.capability}>
                <div>
                  <strong>{capabilityLabel(t, entitlement.capability)}</strong>
                  <span>
                    {t(
                      !entitlement.enabled
                        ? "commercial.subscription.notIncluded"
                        : entitlement.source === "OVERRIDE"
                          ? "platformPage.tenant.plan.resources.overridden"
                          : entitlement.source === "PLAN"
                            ? "platformPage.tenant.plan.resources.included"
                            : "platformPage.tenant.plan.resources.enabled",
                    )}
                  </span>
                </div>
                <div>
                  <span>
                    {entitlement.limit === null
                      ? t("commercial.subscription.noLimit")
                      : t("platformPage.tenant.plan.limit", {
                          value: entitlement.limit,
                        })}
                  </span>
                  {usage.data && (
                    <span>
                      {t("commercial.subscription.consumed", {
                        value: usageFor(
                          entitlement,
                          usage.data.metrics,
                          "consumed",
                        ),
                      })}{" "}
                      ·{" "}
                      {t("commercial.subscription.reserved", {
                        value: usageFor(
                          entitlement,
                          usage.data.metrics,
                          "activeReserved",
                        ),
                      })}
                    </span>
                  )}
                </div>
                <details>
                  <summary>
                    {t("platformPage.tenant.plan.resources.details")}
                  </summary>
                  <dl>
                    <div>
                      <dt>{t("platformPage.tenant.plan.resources.source")}</dt>
                      <dd>
                        {t(
                          entitlement.source === "OVERRIDE"
                            ? "platformPage.tenant.plan.resources.overridden"
                            : entitlement.source === "PLAN"
                              ? "platformPage.tenant.plan.resources.planSource"
                              : "platformPage.tenant.plan.resources.unknownSource",
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>{t("platformPage.tenant.plan.capabilityLabel")}</dt>
                      <dd>{entitlement.capability}</dd>
                    </div>
                    {entitlement.periodStart && entitlement.periodEnd && (
                      <div>
                        <dt>
                          {t("platformPage.tenant.plan.resources.window")}
                        </dt>
                        <dd>
                          {formatPlatformDate(
                            entitlement.periodStart,
                            i18n.language,
                          )}{" "}
                          —{" "}
                          {formatPlatformDate(
                            entitlement.periodEnd,
                            i18n.language,
                          )}
                        </dd>
                      </div>
                    )}
                  </dl>
                </details>
              </li>
            ))}
        </ul>
        {subscription.data.entitlements.length === 0 ? (
          <p>{t("platformPage.tenant.plan.noCapabilities")}</p>
        ) : (
          !subscription.data.entitlements.some((entry) =>
            `${capabilityLabel(t, entry.capability)} ${entry.capability}`
              .toLocaleLowerCase()
              .includes(search.toLocaleLowerCase()),
          ) && (
            <p role="status">
              {t("platformPage.tenant.plan.resources.noMatches")}
            </p>
          )
        )}
        {usage.data && (
          <p>
            {t("platformPage.tenant.plan.resources.window")}:{" "}
            {formatPlatformDate(usage.data.periodStart, i18n.language)} —{" "}
            {formatPlatformDate(usage.data.periodEnd, i18n.language)}
          </p>
        )}
      </section>

      {subscription.data.overrides.length > 0 && (
        <section className="pt-overrides" aria-labelledby="pt-overrides-title">
          <h4 id="pt-overrides-title">
            {t("platformPage.tenant.plan.overridesTitle")}
          </h4>
          <ul>
            {subscription.data.overrides.map((override) => (
              <li key={override.id}>
                <span>
                  <strong>{capabilityLabel(t, override.capability)}</strong>
                  {override.reason} ·{" "}
                  {override.enabled === null
                    ? t("platformPage.tenant.plan.enabledInherited")
                    : override.enabled
                      ? t("platformPage.tenant.plan.enabled")
                      : t("platformPage.tenant.plan.disabled")}
                  {override.limit === null
                    ? ""
                    : ` · ${t("platformPage.tenant.plan.limit", { value: override.limit })}`}
                  <small>
                    {override.expiresAt
                      ? t(
                          "platformPage.tenant.plan.consequenceOverrideExpires",
                          {
                            date: formatPlatformDate(
                              override.expiresAt,
                              i18n.language,
                            ),
                          },
                        )
                      : t(
                          "platformPage.tenant.plan.consequenceOverrideForever",
                        )}
                  </small>
                </span>
                {/*
                  TIRAR ALGO QUE O CLIENTE TEM AGORA e destrutivo, e o botao
                  passa a parecer: `danger`, com o que ele perde escrito.
                */}
                <Button
                  variant="danger"
                  size="sm"
                  icon={<Trash2 size={13} />}
                  disabled={!mayCommand || busy}
                  onClick={() => {
                    const attempt = review("revoke", override.id);
                    if (!attempt) return;
                    setPending({
                      attemptId: attempt.id,
                      title: t("platformPage.tenant.plan.revoke"),
                      description: t("platformPage.tenant.plan.confirmRevoke", {
                        capability: override.capability,
                        tenant: tenantLabel,
                      }),
                      consequences: [
                        t("platformPage.tenant.plan.consequenceBackToPlan", {
                          capability: override.capability,
                        }),
                        t("platformPage.tenant.plan.consequenceRevokeNow"),
                      ],
                      footnote: t("platformPage.tenant.plan.footnoteRegrant"),
                      tone: "danger",
                      confirmLabel: t("platformPage.tenant.plan.revoke"),
                    });
                  }}
                >
                  {t("platformPage.tenant.plan.revoke")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <DialogPresence>
        {pending && (
          <ConfirmDialog
            tone={pending.tone}
            icon={
              pending.tone === "danger" ? (
                <ShieldAlert size={20} />
              ) : (
                <Gauge size={20} />
              )
            }
            title={pending.title}
            description={pending.description}
            consequences={pending.consequences}
            footnote={pending.footnote}
            confirmLabel={pending.confirmLabel}
            busy={busy || !mayCommand}
            onClose={closeReview}
            onConfirm={() => {
              const action = pending;
              setPending(null);
              setEditor(null);
              void commands.submitReviewed(action.attemptId);
            }}
          />
        )}
      </DialogPresence>

      <footer className="pt-foot">
        <Gauge size={13} /> {t("platformPage.tenant.plan.footer")}
      </footer>
    </section>
  );
}

/**
 * PORTE DO CLIENTE — faixa e direcao, nunca o valor.
 *
 * O QUE ESTE CARTAO DECIDE MOSTRAR, e por que nao mostra mais.
 * `tenant-scale.ts` publica faixa, direcao, contagem de contas e a janela; nao
 * publica centavo nenhum, e o tipo do cliente tambem nao tem onde carregar um.
 * O cartao repete a mesma disciplina: nao deriva, nao estima, nao divide.
 *
 * O ESTADO SEM FAIXA E O MAIS IMPORTANTE DA TELA, e ele nao e um vazio.
 * Abaixo do piso de contas do mes a faixa NAO SAI — e a resposta certa nao e
 * travessao, e "nao operou o suficiente para classificar", com o numero de
 * contas ao lado. Um travessao ali diria "nao sei" sobre um fato que o sistema
 * sabe perfeitamente, e o fato e o sinal de cancelamento que o dono da
 * plataforma estava procurando. `platform-kpi.ts` existe nesta base porque a
 * tira de KPIs cometeu exatamente esse erro com o zero.
 *
 * A JANELA E O ULTIMO MES FECHADO e aparece escrita: sem ela, "caindo" seria
 * lido como "caindo hoje", e a decisao comercial sairia com a resolucao errada.
 */
function TenantScaleCard({ scale }: { scale: TenantScale | null }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;

  /*
   * Contrato ausente e diferente de piso nao atingido. Uma API mais antiga que
   * o web nao manda `scale`, e desenhar "nao operou" nesse caso seria afirmar
   * sobre o cliente uma coisa que ninguem mediu.
   */
  if (!scale) return null;

  const period = t("platformPage.tenant.scale.window", {
    month: formatPlatformMonth(scale.window.start, locale),
  });
  const withheld = scale.band === null;

  return (
    <section className="pt-scale" aria-labelledby="pt-scale-title">
      <header>
        <span className="cc-kicker">
          {t("platformPage.tenant.scale.kicker")}
        </span>
        <h4 id="pt-scale-title">{t("platformPage.tenant.scale.title")}</h4>
        <time dateTime={scale.window.start}>{period}</time>
      </header>

      <div className="pt-scale-grid">
        <MetricCard
          label={t("platformPage.tenant.scale.bandLabel")}
          value={
            withheld
              ? t("platformPage.tenant.scale.withheldValue")
              : t(`platformPage.tenant.scale.bands.${scale.band}`)
          }
          sub={
            withheld
              ? t("platformPage.tenant.scale.withheldSub", {
                  floor: scale.floorBills,
                })
              : t("platformPage.tenant.scale.bandSub")
          }
          className={withheld ? "is-withheld" : undefined}
          icon={<TrendingUp size={15} aria-hidden="true" />}
        />
        <MetricCard
          label={t("platformPage.tenant.scale.trendLabel")}
          value={<StatusBadge info={scaleTrendInfo(t, scale.trend)} dot />}
          sub={t("platformPage.tenant.scale.trendSub")}
        />
        <MetricCard
          label={t("platformPage.tenant.scale.billsLabel")}
          value={String(scale.closedBills)}
          sub={t("platformPage.tenant.scale.billsSub", {
            floor: scale.floorBills,
          })}
        />
      </div>

      {withheld && (
        /*
         * NAO E ERRO E NAO E VAZIO: e sinal de cancelamento. O texto diz isso
         * com essas palavras, e o `role="status"` o coloca no fluxo de leitura
         * de quem usa leitor de tela — nao no de alerta, que seria mentira.
         */
        <p className="pt-scale-churn" role="status">
          <AlertTriangle size={13} aria-hidden="true" />
          {t("platformPage.tenant.scale.churnSignal", {
            floor: scale.floorBills,
            bills: scale.closedBills,
          })}
        </p>
      )}

      <footer>
        {t("platformPage.tenant.scale.privacyNote")}
        <code>{scale.revenueSource}</code>
      </footer>
    </section>
  );
}

/**
 * EXTRATO DE MENSALIDADE — o que o cliente deve a plataforma.
 *
 * A rota existe desde sempre (`GET .../commercial/billing`) e nunca teve tela:
 * ate 30/08/2026 o unico jeito de saber se um cliente pagou era abrir o
 * provedor de cobranca ou o banco. Sao os DOIS DINHEIROS separados — aqui nao
 * ha nada do caixa do restaurante, so a assinatura do SaaS.
 *
 * O QUE A TELA NAO FAZ: somar. `amountCents` da fatura e `amountCents` do
 * pagamento sao dinheiros diferentes — o segundo pode ser parcial, falho ou
 * estornado —, e um total inventado aqui seria um terceiro numero que o
 * servidor nunca afirmou. Cada linha mostra o que o servidor mandou.
 */
export function PlatformTenantBillingPanel({ token, tenantId }: BaseProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const query = usePlatformPanelRead(
    useQuery({
      queryKey: platformQueryKeys.billing(tenantId),
      queryFn: ({ signal }) =>
        api.platformTenantBilling(token, tenantId, { signal }),
      staleTime: 30_000,
    }),
    platformQueryKeys.billing(tenantId),
  );

  if (query.loading) {
    return (
      <section className="pt-panel" aria-labelledby="pt-billing-title">
        <PanelHead
          kicker={t("platformPage.tenant.billing.kicker")}
          title={t("platformPage.tenant.billing.title")}
          id="pt-billing-title"
          onRefresh={() => void query.refetch()}
          fetching
        />
        <div className="pt-invoice-list" aria-busy="true">
          <Skeleton height={72} />
          <Skeleton height={72} />
          <Skeleton height={72} />
        </div>
      </section>
    );
  }
  if (!query.data) {
    return (
      <PanelError
        text={t(
          query.denied
            ? "platformPage.tenant.read.denied"
            : "platformPage.tenant.billing.loadError",
        )}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const invoices = query.data;
  const open = invoices.filter(
    (invoice) => invoice.status === "OPEN" || invoice.status === "DRAFT",
  );
  const overdue = open.filter(
    (invoice) => invoice.dueAt !== null && new Date(invoice.dueAt) < new Date(),
  );

  return (
    <section className="pt-panel" aria-labelledby="pt-billing-title">
      <PanelHead
        kicker={t("platformPage.tenant.billing.kicker")}
        title={t("platformPage.tenant.billing.title")}
        id="pt-billing-title"
        onRefresh={() => void query.refetch()}
        fetching={query.isFetching}
      />
      <PlatformPanelReadNotice query={query} />

      <div className="pt-usage-grid">
        <MetricCard
          label={t("platformPage.tenant.billing.invoicesLabel")}
          value={String(invoices.length)}
          sub={t("platformPage.tenant.billing.invoicesSub")}
        />
        <MetricCard
          label={t("platformPage.tenant.billing.openLabel")}
          value={String(open.length)}
          sub={t("platformPage.tenant.billing.openSub", {
            count: overdue.length,
          })}
          className={overdue.length > 0 ? "is-withheld" : undefined}
        />
      </div>

      {invoices.length === 0 ? (
        <div className="pt-empty">
          <ReceiptText size={20} aria-hidden="true" />
          <span>
            <strong>{t("platformPage.tenant.billing.emptyTitle")}</strong>
            {t("platformPage.tenant.billing.emptyBody")}
          </span>
        </div>
      ) : (
        <ul className="pt-invoice-list">
          {invoices.map((invoice) => (
            <li
              key={invoice.id}
              className={`is-${invoice.status.toLowerCase()}`}
            >
              <header>
                <div>
                  <strong>
                    {formatPlatformMoney(
                      invoice.amountCents,
                      invoice.currency,
                      locale,
                    )}
                  </strong>
                  <span>
                    {invoice.periodStart && invoice.periodEnd
                      ? t("platformPage.tenant.billing.period", {
                          start: formatPlatformDate(
                            invoice.periodStart,
                            locale,
                          ),
                          end: formatPlatformDate(invoice.periodEnd, locale),
                        })
                      : t("platformPage.tenant.billing.noPeriod")}
                  </span>
                </div>
                <StatusBadge info={invoiceStatusInfo(t, invoice.status)} dot />
              </header>
              <dl>
                <div>
                  <dt>{t("platformPage.tenant.billing.dueAt")}</dt>
                  <dd>
                    {invoice.dueAt
                      ? formatPlatformDate(invoice.dueAt, locale)
                      : t("platformPage.tenant.billing.none")}
                  </dd>
                </div>
                <div>
                  <dt>{t("platformPage.tenant.billing.paidAt")}</dt>
                  <dd>
                    {invoice.paidAt
                      ? formatPlatformDateTime(invoice.paidAt, locale)
                      : t("platformPage.tenant.billing.none")}
                  </dd>
                </div>
                <div>
                  <dt>{t("platformPage.tenant.billing.attempts")}</dt>
                  <dd>{invoice.chargeAttempts}</dd>
                </div>
                <div>
                  <dt>{t("platformPage.tenant.billing.provider")}</dt>
                  <dd>{invoice.provider}</dd>
                </div>
              </dl>

              {/*
                COBRANCA EM VOO. Pix e boleto nascem "emitidos e esperando", e
                sem esta linha uma fatura em aberto com QR valido parece uma
                fatura que ninguem cobrou — o super-admin emitiria outra.
              */}
              {invoice.pendingChargeId && (
                <p className="pt-invoice-pending" role="status">
                  <ListChecks size={13} aria-hidden="true" />
                  {t("platformPage.tenant.billing.pendingCharge", {
                    expires: invoice.pendingChargeExpiresAt
                      ? formatPlatformDateTime(
                          invoice.pendingChargeExpiresAt,
                          locale,
                        )
                      : t("platformPage.tenant.billing.none"),
                  })}
                </p>
              )}

              {invoice.payments.length === 0 ? (
                <p className="pt-invoice-empty">
                  {t("platformPage.tenant.billing.noPayments")}
                </p>
              ) : (
                <ul className="pt-payment-list">
                  {invoice.payments.map((payment) => (
                    <li key={payment.id}>
                      <StatusBadge
                        info={paymentStatusInfo(t, payment.status)}
                        dot
                      />
                      <strong>
                        {formatPlatformMoney(
                          payment.amountCents,
                          invoice.currency,
                          locale,
                        )}
                      </strong>
                      <time dateTime={payment.occurredAt}>
                        {formatPlatformDateTime(payment.occurredAt, locale)}
                      </time>
                      {/* O motivo da falha e o que o super-admin repete ao
                          cliente. Esconde-lo transforma "nao pagou" num
                          misterio que so o provedor sabe explicar. */}
                      {payment.failureCode && (
                        <span className="pt-payment-failure">
                          {payment.failureCode}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}

      <footer className="pt-foot">
        <ReceiptText size={13} aria-hidden="true" />{" "}
        {t("platformPage.tenant.billing.footer")}
      </footer>
    </section>
  );
}

export function PlatformTenantOnboardingPanel({ token, tenantId }: BaseProps) {
  const { t } = useTranslation();
  const query = usePlatformPanelRead(
    useQuery({
      queryKey: platformQueryKeys.onboarding(tenantId),
      queryFn: ({ signal }) =>
        api.platformTenantOnboarding(token, tenantId, { signal }),
      staleTime: 30_000,
    }),
    platformQueryKeys.onboarding(tenantId),
  );
  if (query.loading)
    return <PanelState text={t("platformPage.tenant.onboarding.loading")} />;
  if (!query.data)
    return (
      <PanelError
        text={t(
          query.denied
            ? "platformPage.tenant.read.denied"
            : "platformPage.tenant.onboarding.loadError",
        )}
        onRetry={() => void query.refetch()}
      />
    );
  return (
    <section className="pt-panel" aria-labelledby="pt-onboarding-title">
      <PanelHead
        kicker={t("platformPage.tenant.onboarding.kicker")}
        title={t("platformPage.tenant.onboarding.title")}
        id="pt-onboarding-title"
        onRefresh={() => void query.refetch()}
        fetching={query.isFetching}
      />
      <PlatformPanelReadNotice query={query} />
      {query.data.length === 0 ? (
        <div className="pt-empty">
          <ListChecks size={20} />
          <span>
            <strong>{t("platformPage.tenant.onboarding.emptyTitle")}</strong>
            {t("platformPage.tenant.onboarding.emptyBody")}
          </span>
        </div>
      ) : (
        <ol className="pt-run-list">
          {query.data.map((run) => (
            <OnboardingRunCard key={run.id} run={run} />
          ))}
        </ol>
      )}
    </section>
  );
}

/**
 * O UNICO ENDPOINT DESTAS DUAS ABAS ESTA ATRAS DE UMA PAREDE DE RELEASE.
 *
 * `IntegrationsPlatformController` inteiro carrega
 * `@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')`, e em producao essa
 * capability e falsa por decisao de produto (parede beta INT-01). O guard
 * responde 404 de proposito — e o painel traduzia isso como "erro ao carregar"
 * com um botao Repetir que nunca funcionaria, em toda conta, para sempre.
 *
 * Desligado por decisao NAO e falha. Quando o servidor DIZ que a capability
 * esta off, a consulta nem monta e a aba explica o motivo, sem `role="alert"` e
 * sem convite a repetir. Quando o mapa de flags ainda esta chegando (`hold`) ou
 * o servidor nao disse nada (API antiga, erro do proprio mapa -> `mount`), o
 * caminho normal segue: esconder falha real como se fosse capability off e a
 * mesma mentira, so que na direcao oposta.
 */
export function PlatformTenantIntegrationPanel({
  token,
  tenantId,
  detailed = false,
}: BaseProps & { detailed?: boolean }) {
  const { t } = useTranslation();
  const releasePolicy = releaseCapabilityQueryPolicy(
    useEffectiveFeatureFlags(),
    "INTEGRATION_WRITES_ENABLED",
  );
  const query = usePlatformPanelRead(
    useQuery({
      queryKey: platformQueryKeys.integrations(tenantId),
      queryFn: ({ signal }) =>
        api.platformTenantIntegrationDataHealth(token, tenantId, { signal }),
      staleTime: 20_000,
      enabled: releasePolicy === "mount",
    }),
    platformQueryKeys.integrations(tenantId),
  );
  if (releasePolicy === "unavailable")
    return (
      <div className="pt-state" role="status">
        <ShieldAlert size={19} />
        <strong>{t("platformPage.tenant.integrations.unavailable")}</strong>
        <span>{t("platformPage.tenant.integrations.unavailableBody")}</span>
      </div>
    );
  if (releasePolicy === "hold" || query.loading)
    return <PanelState text={t("platformPage.tenant.integrations.loading")} />;
  if (!query.data)
    return (
      <PanelError
        text={t(
          query.denied
            ? "platformPage.tenant.read.denied"
            : "platformPage.tenant.integrations.loadError",
        )}
        onRetry={() => void query.refetch()}
      />
    );
  const data = query.data;
  return (
    <section className="pt-panel" aria-labelledby="pt-integrations-title">
      <PanelHead
        kicker={
          detailed
            ? t("platformPage.tenant.integrations.kickerQuality")
            : t("platformPage.tenant.integrations.kickerGateway")
        }
        title={
          detailed
            ? t("platformPage.tenant.integrations.titleDetailed")
            : t("platformPage.tenant.integrations.title")
        }
        id="pt-integrations-title"
        onRefresh={() => void query.refetch()}
        fetching={query.isFetching}
      />
      <PlatformPanelReadNotice query={query} />
      <div
        className="pt-health-kpis"
        aria-label={t("platformPage.tenant.integrations.summaryAria")}
      >
        <Metric
          icon={Building2}
          label={t("platformPage.tenant.integrations.metricBranches")}
          value={data.totals.branches}
        />
        <Metric
          icon={Link2}
          label={t("platformPage.tenant.integrations.metricConnections")}
          value={data.totals.connections}
        />
        <Metric
          icon={AlertTriangle}
          label={t("platformPage.tenant.integrations.metricOpenIssues")}
          value={data.totals.openIssues}
          warning={data.totals.openIssues > 0}
        />
      </div>
      {data.branches.length === 0 ? (
        <div className="pt-empty">
          <Database size={20} />
          <span>
            <strong>{t("platformPage.tenant.integrations.emptyTitle")}</strong>
            {t("platformPage.tenant.integrations.emptyBody")}
          </span>
        </div>
      ) : (
        <div className="pt-branch-list">
          {data.branches.map((branch) => (
            <article key={branch.branchId}>
              <header>
                <strong>
                  {t("platformPage.tenant.integrations.branch", {
                    id: branch.branchId,
                  })}
                </strong>
                <span>
                  {t("platformPage.tenant.integrations.connections", {
                    count: branch.connections.length,
                  })}
                </span>
              </header>
              <div>
                {branch.connections.map((connection) => (
                  <ConnectionHealth
                    key={connection.publicId}
                    connection={connection}
                    detailed={detailed}
                  />
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
      <footer className="pt-foot">
        <Database size={13} /> {t("platformPage.tenant.integrations.footer")}
      </footer>
    </section>
  );
}

/**
 * O BECO QUE ESTA ABA CRIAVA.
 *
 * O texto mandava: "Use 'Entrar como' no Resumo". O botao "Entrar como" so
 * existe com `IMPERSONATION_ENABLED` ligada — e ela esta DESLIGADA em producao,
 * atras de SUP-01. A tela mandava apertar um botao que ela mesma escondia, e
 * quem seguisse a instrucao voltava para o Resumo e nao achava nada.
 *
 * Duas curas, uma de cada lado: o Resumo passou a mostrar o botao SEMPRE
 * (desabilitado, com o motivo), e este texto parou de citar um controle. Ele
 * agora diz onde a leitura mora e, quando o acesso esta fechado, diz que esta
 * fechado. `supportAccessEnabled` chega de cima porque quem monta esta aba ja
 * leu a capability — pedir de novo aqui abriria uma segunda leitura que poderia
 * discordar da primeira.
 */
export function PlatformTenantImpactPanel({
  supportAccessEnabled = false,
  peopleHref,
}: {
  supportAccessEnabled?: boolean;
  peopleHref?: string;
}) {
  const { t } = useTranslation();
  return (
    <section className="pt-panel" aria-labelledby="pt-impact-title">
      <div className="pt-impact-lock">
        <BarChart3 size={30} aria-hidden="true" />
        <span className="cc-kicker">
          {t("platformPage.tenant.impact.kicker")}
        </span>
        <h3 id="pt-impact-title">{t("platformPage.tenant.impact.title")}</h3>
        <p>{t("platformPage.tenant.impact.body")}</p>
        <p className="pt-impact-route">
          {supportAccessEnabled
            ? t("platformPage.tenant.impact.routeOpen")
            : t("platformPage.tenant.impact.routeClosed")}
        </p>
        <div>
          <ShieldAlert size={15} /> {t("platformPage.tenant.impact.note")}
        </div>
      </div>
      {supportAccessEnabled && peopleHref && (
        <a href={peopleHref}>{t("platformPage.tenant.impact.peopleLink")}</a>
      )}
    </section>
  );
}

function PanelHead({
  kicker,
  title,
  id,
  onRefresh,
  fetching,
}: {
  kicker: string;
  title: string;
  id: string;
  onRefresh: () => void;
  fetching: boolean;
}) {
  const { t } = useTranslation();
  return (
    <header className="pt-panel-head">
      <div>
        <span className="cc-kicker">{kicker}</span>
        <h3 id={id}>{title}</h3>
      </div>
      <button type="button" onClick={onRefresh} disabled={fetching}>
        <RefreshCcw size={13} />{" "}
        {fetching
          ? t("platformPage.common.refreshing")
          : t("platformPage.common.refresh")}
      </button>
    </header>
  );
}

function PanelState({ text }: { text: string }) {
  return (
    <div className="pt-state" role="status">
      {text}
    </div>
  );
}
function PanelError({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="pt-state is-error" role="alert">
      <AlertTriangle size={19} />
      <strong>{text}</strong>
      <button type="button" onClick={onRetry}>
        {t("platformPage.common.retry")}
      </button>
    </div>
  );
}

/**
 * DESFECHO DA REATIVACAO — declarado pelo servidor, nunca inferido do clique.
 *
 * Sao quatro respostas diferentes e a tela nao pode empilhar as quatro na mesma
 * frase: o acesso voltou nesta assinatura; o acesso voltou numa assinatura NOVA
 * (a anterior estava cancelada e virou historico); nada foi feito porque o
 * portao ja estava aberto; e — se o servidor um dia responder 200 sem devolver
 * acesso — o aviso de que a conta continua trancada, que e o oposto de um
 * "pronto!" mentiroso.
 */
function ReactivationOutcome({
  outcome,
  locale,
  onDismiss,
}: {
  outcome: CommercialSubscriptionReactivation;
  locale: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const until = formatPlatformDate(
    outcome.subscription.currentPeriodEnd,
    locale,
  );
  if (!outcome.access.effective) {
    return (
      <div className="pt-inline-error" role="alert">
        <strong>{t("platformPage.tenant.plan.reactivateStillBlocked")}</strong>{" "}
        {t("platformPage.tenant.plan.reactivateStillBlockedBody")}
      </div>
    );
  }
  const body = !outcome.reactivated
    ? t("platformPage.tenant.plan.reactivateNoopBody", { until })
    : outcome.created
      ? t("platformPage.tenant.plan.reactivateCreatedBody", { until })
      : t("platformPage.tenant.plan.reactivateDoneBody", { until });
  return (
    <div className="pt-inline-note" role="status">
      <CheckCircle2 size={14} aria-hidden="true" />
      <span>
        <strong>
          {outcome.reactivated
            ? t("platformPage.tenant.plan.reactivateDone")
            : t("platformPage.tenant.plan.reactivateNoop")}
        </strong>
        {body}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t("platformPage.tenant.plan.dismissOutcome")}
      >
        <X size={13} />
      </button>
    </div>
  );
}

function AdminFormHead({
  title,
  onClose,
}: {
  title: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <header>
      <strong>{title}</strong>
      <button
        type="button"
        onClick={onClose}
        aria-label={t("platformPage.tenant.closeForm", { title })}
      >
        <X size={14} />
      </button>
    </header>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  warning = false,
}: {
  icon: typeof Link2;
  label: string;
  value: number;
  warning?: boolean;
}) {
  return (
    <article className={warning ? "is-warning" : ""}>
      <Icon size={17} />
      <span>
        {label}
        <strong>{value}</strong>
      </span>
    </article>
  );
}

function OnboardingRunCard({ run }: { run: OnboardingRun }) {
  const { t, i18n } = useTranslation();
  const complete = run.steps.filter(
    (step) => step.status === "COMPLETED",
  ).length;
  const percent = run.steps.length
    ? Math.round((complete / run.steps.length) * 100)
    : 0;
  return (
    <li>
      <div className="pt-run-icon">
        {run.status === "COMPLETED" ? (
          <CheckCircle2 size={18} />
        ) : (
          <CircleDot size={18} />
        )}
      </div>
      <div>
        <strong>
          {run.branchId
            ? t("platformPage.tenant.onboarding.branchScope", {
                id: run.branchId,
              })
            : t("platformPage.tenant.onboarding.tenantScope")}
        </strong>
        <span>
          {runStatus(t, run.status)} ·{" "}
          {t("platformPage.tenant.onboarding.stepsCount", {
            complete,
            total: run.steps.length,
          })}
        </span>
      </div>
      <div
        className="pt-mini-progress"
        role="progressbar"
        aria-label={t("platformPage.tenant.onboarding.progressAria")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <time>
        {formatPlatformDate(
          run.updatedAt,
          i18n.resolvedLanguage ?? i18n.language,
        )}
      </time>
    </li>
  );
}

function ConnectionHealth({
  connection,
  detailed,
}: {
  connection: IntegrationDataHealth;
  detailed: boolean;
}) {
  const { t, i18n } = useTranslation();
  const stale =
    !connection.lastSuccessfulSyncAt ||
    Date.now() - new Date(connection.lastSuccessfulSyncAt).getTime() >
      86_400_000;
  return (
    <div className={`pt-connection is-${connection.status.toLowerCase()}`}>
      <span className="pt-connection-dot" />
      <div>
        <strong>{connection.displayName}</strong>
        <small>
          {connection.provider} · {connection.status}
        </small>
      </div>
      <dl>
        <div>
          <dt>{t("platformPage.tenant.integrations.records")}</dt>
          <dd>{connection.records}</dd>
        </div>
        <div>
          <dt>{t("platformPage.tenant.integrations.openIssues")}</dt>
          <dd>{connection.openIssues}</dd>
        </div>
        {detailed && (
          <div>
            <dt>{t("platformPage.tenant.integrations.lastSync")}</dt>
            <dd>
              {connection.lastSuccessfulSyncAt
                ? formatPlatformDateTime(
                    connection.lastSuccessfulSyncAt,
                    i18n.resolvedLanguage ?? i18n.language,
                  )
                : t("platformPage.tenant.integrations.never")}
            </dd>
          </div>
        )}
        {detailed && (
          <div>
            <dt>{t("platformPage.tenant.integrations.readLabel")}</dt>
            <dd>
              {stale
                ? t("platformPage.tenant.integrations.stale")
                : t("platformPage.tenant.integrations.fresh")}
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

function usageFor(
  entitlement: CommercialEntitlement,
  metrics: Array<{ metric: string; consumed: number; activeReserved: number }>,
  field: "consumed" | "activeReserved",
) {
  const metric =
    metrics.find((item) => item.metric === entitlement.capability) ??
    metrics.find(
      (item) =>
        item.metric === entitlement.capability.replace(/\.monthly$/, ""),
    );
  return metric?.[field] ?? 0;
}
function subscriptionStatus(t: Translator, value: string) {
  const key = (
    {
      TRIAL: "platformPage.tenant.subscriptionStatus.trial",
      ACTIVE: "platformPage.tenant.subscriptionStatus.active",
      PAST_DUE: "platformPage.tenant.subscriptionStatus.pastDue",
      LIMITED: "platformPage.tenant.subscriptionStatus.limited",
      SUSPENSION_SCHEDULED:
        "platformPage.tenant.subscriptionStatus.suspensionScheduled",
      SUSPENDED: "platformPage.tenant.subscriptionStatus.suspended",
      CANCELLED: "platformPage.tenant.subscriptionStatus.cancelled",
    } as Record<string, string>
  )[value];
  return key ? t(key) : value;
}
/**
 * COPIA CLIENTE DA TABELA DE TRANSICOES — e o `?? ["CANCELLED"]` do fim e a
 * parte perigosa.
 *
 * Quando a regua ganhou `LIMITED` e `SUSPENSION_SCHEDULED` em 25/08/2026, uma
 * conta nesses estados caia no fallback: a UNICA opcao oferecida ao super-admin
 * seria **cancelar o cliente**. Nao estoura, nao avisa — apresenta a pior acao
 * possivel como se fosse a unica.
 *
 * A tabela real e `SUBSCRIPTION_TRANSITIONS` em
 * `services/api/src/commercial/commercial.types.ts`, e o servidor recusa o que
 * nao estiver la. Isto aqui existe so para nao OFERECER o invalido.
 */
function allowedStatuses(value: string): CommercialSubscriptionStatus[] {
  return (
    (
      {
        TRIAL: ["TRIAL", "ACTIVE", "SUSPENDED", "CANCELLED"],
        ACTIVE: ["ACTIVE", "PAST_DUE", "SUSPENDED", "CANCELLED"],
        PAST_DUE: [
          "PAST_DUE",
          "ACTIVE",
          "LIMITED",
          "SUSPENSION_SCHEDULED",
          "SUSPENDED",
          "CANCELLED",
        ],
        LIMITED: [
          "LIMITED",
          "ACTIVE",
          "SUSPENSION_SCHEDULED",
          "SUSPENDED",
          "CANCELLED",
        ],
        SUSPENSION_SCHEDULED: [
          "SUSPENSION_SCHEDULED",
          "ACTIVE",
          "SUSPENDED",
          "CANCELLED",
        ],
        SUSPENDED: ["SUSPENDED", "ACTIVE", "CANCELLED"],
        CANCELLED: ["CANCELLED"],
      } as Record<string, CommercialSubscriptionStatus[]>
    )[value] ?? ["CANCELLED"]
  );
}
function todayInput() {
  return new Date().toISOString().slice(0, 10);
}
function daysFromNowInput(days: number) {
  const value = new Date();
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function inputDateIso(value: string) {
  return new Date(`${value}T00:00:00.000Z`).toISOString();
}
function formatPlatformMonth(value: string, locale: string) {
  const instant = parseExplicitInstant(value);
  return instant === null
    ? value
    : new Intl.DateTimeFormat(locale, {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(instant);
}

/** Direcao contra o proprio historico da conta. Nunca contra outros clientes. */
function scaleTrendInfo(t: Translator, trend: TenantScaleTrend): StatusInfo {
  const tone: Tone =
    trend === "RISING"
      ? "success"
      : trend === "FALLING"
        ? "danger"
        : trend === "STEADY"
          ? "info"
          : "neutral";
  return { label: t(`platformPage.tenant.scale.trends.${trend}`), tone };
}

function invoiceStatusInfo(
  t: Translator,
  status: PlatformBillingInvoice["status"],
): StatusInfo {
  const tone: Tone =
    status === "PAID"
      ? "success"
      : status === "OPEN"
        ? "warning"
        : status === "UNCOLLECTIBLE"
          ? "danger"
          : "neutral";
  return { label: t(`platformPage.tenant.billing.status.${status}`), tone };
}

function paymentStatusInfo(
  t: Translator,
  status: PlatformBillingPayment["status"],
): StatusInfo {
  const tone: Tone =
    status === "SUCCEEDED"
      ? "success"
      : status === "FAILED"
        ? "danger"
        : status === "REFUNDED"
          ? "info"
          : "warning";
  return {
    label: t(`platformPage.tenant.billing.paymentStatus.${status}`),
    tone,
  };
}

function formatPlatformMoney(cents: number, currency: string, locale: string) {
  return formatCanonicalMoney(cents, { locale, currency });
}
function runStatus(t: Translator, value: OnboardingRun["status"]) {
  return t(
    (
      {
        NOT_STARTED: "platformPage.tenant.runStatus.notStarted",
        IN_PROGRESS: "platformPage.tenant.runStatus.inProgress",
        BLOCKED: "platformPage.tenant.runStatus.blocked",
        READY: "platformPage.tenant.runStatus.ready",
        COMPLETED: "platformPage.tenant.runStatus.completed",
        CANCELLED: "platformPage.tenant.runStatus.cancelled",
      } as const
    )[value],
  );
}
function formatPlatformDate(value: string, locale: string) {
  return formatCanonicalDateTime(
    parseExplicitInstant(value),
    { locale, timeZone: "UTC" },
    { dateStyle: "medium" },
  );
}
function formatPlatformDateTime(value: string, locale: string) {
  return formatCanonicalDateTime(
    parseExplicitInstant(value),
    { locale, timeZone: "UTC" },
    {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    },
  );
}
