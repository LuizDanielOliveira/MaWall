import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Ban,
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  CircleDot,
  Clock3,
  Flag,
  ListChecks,
  RefreshCcw,
  Rocket,
  SkipForward,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type OnboardingRun,
  type OnboardingStepStatus,
} from "../../lib/api";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  type RemoteDataState,
} from "../../lib/remote-data-state";
import {
  formatDate as formatBranchDate,
  formatDateTime as formatBranchDateTime,
} from "../../ui/formatters";
import "../../customers.css";
import "../commercial/commercial.css";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import "./onboarding.css";
import { onboardingDestination, returnMatchesRun, type OnboardingReturnContext, type OnboardingDestination } from "./onboarding-navigation";
import type { SectionAccessContext } from "../../lib/section-access";

type Props = {
  token: string | null;
  canManage: boolean;
  scope: string;
  accessContext: SectionAccessContext;
  visibleSections: readonly string[];
  returnContext?: OnboardingReturnContext | null;
  onConfigure: (runId: string, stepKey: string, target: OnboardingDestination) => void;
  onReturnHandled?: () => void;
  navigationBlocked?: boolean;
  onRemoteStateChange?: (state: RemoteDataState, updatedAt: number) => void;
};

export function OnboardingChecklist({
  token,
  canManage,
  scope, accessContext, visibleSections, returnContext, onConfigure, onReturnHandled,
  navigationBlocked = false,
  onRemoteStateChange,
}: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [targetAt, setTargetAt] = useState("");
  const [blockingStep, setBlockingStep] = useState<string | null>(null);
  const [blockedReason, setBlockedReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["onboarding", "current", scope],
    queryFn: () => api.onboardingCurrent(token as string),
    enabled: Boolean(token && canManage && scope),
    staleTime: 30_000,
    // Cadencia garantida < staleAfterMs (5min): sem invalidacao realtime aqui,
    // W/2 impede o stale-refetch permanente na tela parada.
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const onboardingState = deriveRemoteDataState({
    signals: [query],
    hasData: query.data !== undefined,
    isEmpty: query.data === null,
    online,
    unavailable: !canManage,
    staleAfterMs: 5 * 60_000,
  });
  const onboardingAuthorityKnown = isRemoteAuthorityKnown(onboardingState);

  useEffect(() => {
    onRemoteStateChange?.(onboardingState, query.dataUpdatedAt);
  }, [onRemoteStateChange, onboardingState, query.dataUpdatedAt]);

  function requireOnboardingAuthority() {
    if (!onboardingAuthorityKnown) {
      throw new Error(t("onboarding.loadError"));
    }
  }

  const start = useMutation({
    mutationFn: () => {
      requireOnboardingAuthority();
      return api.startOnboarding(
        token as string,
        targetAt ? new Date(`${targetAt}T12:00:00`).toISOString() : undefined,
      );
    },
    onSuccess: applyRun,
    onError: showError,
  });
  const step = useMutation({
    mutationFn: (input: {
      key: string;
      status: OnboardingStepStatus;
      blockedReason?: string;
    }) => {
      requireOnboardingAuthority();
      return api.updateOnboardingStep(
        token as string,
        query.data?.id ?? "",
        input.key,
        {
          status: input.status,
          blockedReason: input.blockedReason,
        },
      );
    },
    onSuccess: (run) => {
      applyRun(run);
      setBlockingStep(null);
      setBlockedReason("");
    },
    onError: showError,
  });
  const verify = useMutation({
    mutationFn: (key: string) => {
      requireOnboardingAuthority();
      return api.verifyOnboardingStep(
        token as string,
        query.data?.id ?? "",
        key,
      );
    },
    onSuccess: (run) => {
      applyRun(run);
      if (returnMatchesRun(returnContext, scope, run)) onReturnHandled?.();
    },
    onError: showError,
  });
  const complete = useMutation({
    mutationFn: () => {
      requireOnboardingAuthority();
      return api.completeOnboarding(token as string, query.data?.id ?? "");
    },
    onSuccess: applyRun,
    onError: showError,
  });

  function applyRun(run: OnboardingRun) {
    queryClient.setQueryData(["onboarding", "current", scope], run);
    setActionError(null);
  }

  function showError(error: unknown) {
    setActionError(
      operatorErrorMessage(error, t, t("onboarding.actionError")),
    );
  }

  if (!canManage) {
    return (
      <div className="commerce-state">
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("onboarding.restrictedBody")}</span>
      </div>
    );
  }
  const run = query.data;
  if (!run) {
    return (
      <RemoteDataBoundary
        state={onboardingState}
        updatedAt={query.dataUpdatedAt}
        surface="onboarding"
        onRetry={() => query.refetch()}
        blockInteractionWhenStale
      >
        <section
          className="onboarding-page"
          aria-labelledby="onboarding-empty-title"
        >
          <h2 id="onboarding-empty-title" className="ros-sr-only">
            {t("onboarding.guidedTitle")}
          </h2>
          <section
            className="onboarding-start"
            aria-labelledby="onboarding-start-title"
          >
            <ListChecks size={34} aria-hidden="true" />
            <div>
              <h2 id="onboarding-start-title">{t("onboarding.start.title")}</h2>
              <p>{t("onboarding.start.body")}</p>
            </div>
            <label>
              {t("onboarding.start.targetDate")}
              <input
                type="date"
                value={targetAt}
                onChange={(event) => setTargetAt(event.target.value)}
                disabled={!onboardingAuthorityKnown}
              />
            </label>
            <button
              className="cust-primary"
              onClick={() => start.mutate()}
              disabled={start.isPending || !onboardingAuthorityKnown}
            >
              <Rocket size={15} />{" "}
              {start.isPending
                ? t("onboarding.start.starting")
                : t("onboarding.start.cta")}
            </button>
            {actionError && (
              <div className="cust-form-error" role="alert">
                {actionError}
              </div>
            )}
          </section>
        </section>
      </RemoteDataBoundary>
    );
  }

  const completed = run.steps.filter(
    (item) => item.status === "COMPLETED",
  ).length;
  const required = run.steps.filter((item) => item.required);
  const requiredCompleted = required.filter(
    (item) => item.status === "COMPLETED",
  ).length;
  const percent =
    run.steps.length > 0 ? Math.round((completed / run.steps.length) * 100) : 0;
  const closed = run.status === "COMPLETED" || run.status === "CANCELLED";
  const returned = returnMatchesRun(returnContext, scope, run);
  const next = run.steps.find(item => item.status !== "COMPLETED" && item.status !== "SKIPPED" &&
    onboardingDestination(item.key, accessContext, visibleSections).target);
  function configure(item: OnboardingRun["steps"][number]) {
    if (!online || !onboardingAuthorityKnown || closed || !scope || navigationBlocked) return;
    const destination = onboardingDestination(item.key, accessContext, visibleSections);
    if (destination.target) onConfigure(run!.id, item.key, destination.target);
  }

  const runContent = (
    <section className="onboarding-page" aria-labelledby="onboarding-title">
      <h2 id="onboarding-title" className="ros-sr-only">
        {t("onboarding.srTitle")}
      </h2>

      <section
        className="onboarding-progress"
        aria-label={t("onboarding.progressAria")}
      >
        <div
          className="onboarding-progress-ring"
          role="progressbar"
          aria-label={t("onboarding.ringAria")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        >
          <svg viewBox="0 0 44 44" aria-hidden="true">
            <circle
              className="onboarding-progress-track"
              cx="22"
              cy="22"
              r="18"
            />
            <circle
              className="onboarding-progress-value"
              cx="22"
              cy="22"
              r="18"
              pathLength="100"
              style={{ strokeDashoffset: 100 - percent }}
            />
          </svg>
          <strong>{percent}%</strong>
        </div>
        <div>
          <span className={`onboarding-status is-${run.status.toLowerCase()}`}>
            {runStatus(t, run.status)}
          </span>
          <h2 id="onboarding-progress-title">
            {t("onboarding.stepsDone", { completed, total: run.steps.length })}
          </h2>
          <p>
            {t("onboarding.requiredReady", {
              completed: requiredCompleted,
              total: required.length,
            })}
          </p>
        </div>
        <div className="onboarding-dates">
          <span>
            <Clock3 size={14} />{" "}
            {t("onboarding.startedAt", {
              date: formatDate(run.startedAt ?? run.createdAt),
            })}
          </span>
          <span>
            <CalendarDays size={14} />{" "}
            {t("onboarding.targetAt", {
              date: run.targetAt
                ? formatDate(run.targetAt)
                : t("onboarding.notDefined"),
            })}
          </span>
        </div>
        {/* O "Atualizar" mora no cartao que ele atualiza: sozinho numa barra
            acima do progresso, ele parecia um botao perdido. */}
        <button
          type="button"
          className="cust-ghost onboarding-refresh"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCcw size={14} aria-hidden="true" />{" "}
          {query.isFetching
            ? t("onboarding.refreshing")
            : t("onboarding.refresh")}
        </button>
      </section>

      {query.isFetching && (
        <div className="commerce-stale" role="status">
          {t("onboarding.staleNotice")}
        </div>
      )}
      {actionError && (
        <div className="cust-form-error" role="alert">
          {actionError}
        </div>
      )}

      {returnContext && <div className="onboarding-next" role="status">
        <p>{t(returned ? "onboarding.navigation.returned" : "onboarding.navigation.runChanged")}</p>
        {!returned && <button type="button" className="cust-ghost" onClick={onReturnHandled}>{t("onboarding.navigation.dismiss")}</button>}
      </div>}
      {!closed && next && <section className="onboarding-next" aria-label={t("onboarding.navigation.next")}>
        <div><strong>{t("onboarding.navigation.next")}</strong><p>{next.label}</p></div>
        {navigationBlocked && <p>{t("onboarding.navigation.unsaved")}</p>}
        <button type="button" className="cust-primary" disabled={navigationBlocked || !online || !onboardingAuthorityKnown} onClick={() => configure(next)}>{t("onboarding.navigation.configure")}</button>
      </section>}

      <ol className="onboarding-steps">
        {run.steps.map((item, index) => {
          const Icon = stepIcon(item.status);
          const busy =
            (step.isPending && step.variables?.key === item.key) ||
            (verify.isPending && verify.variables === item.key);
          const evidence = evidenceSummary(item.evidence);
          const destination = onboardingDestination(item.key, accessContext, visibleSections);
          return (
            <li
              key={item.id}
              className={`onboarding-step is-${item.status.toLowerCase()}`}
              data-onboarding-returned={returned && returnContext?.stepKey === item.key || undefined}
            >
              <span className="onboarding-step-index">{index + 1}</span>
              <Icon size={20} aria-hidden="true" />
              <div className="onboarding-step-main">
                <header>
                  <strong>{item.label}</strong>
                  <span>
                    {item.required
                      ? t("onboarding.required")
                      : t("onboarding.optional")}
                  </span>
                </header>
                <p>{stepDescription(t, item.key)}</p>
                {item.status !== "COMPLETED" && destination.reason && <small>{t(`onboarding.navigation.${destination.reason}`)}</small>}
                {item.blockedReason && (
                  <div className="onboarding-blocked">
                    <Ban size={14} /> {item.blockedReason}
                  </div>
                )}
                {evidence && (
                  <small className="onboarding-evidence">
                    <CheckCircle2 size={12} /> {evidence}
                  </small>
                )}
                {item.completedAt && (
                  <small>
                    {t("onboarding.completedAt", {
                      date: formatDateTime(item.completedAt),
                    })}
                  </small>
                )}

                {blockingStep === item.key && !closed && (
                  <form
                    className="onboarding-block-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (blockedReason.trim())
                        step.mutate({
                          key: item.key,
                          status: "BLOCKED",
                          blockedReason: blockedReason.trim(),
                        });
                    }}
                  >
                    <label htmlFor={`blocked-${item.id}`}>
                      {t("onboarding.blockReasonLabel")}
                    </label>
                    <input
                      id={`blocked-${item.id}`}
                      value={blockedReason}
                      onChange={(event) => setBlockedReason(event.target.value)}
                      maxLength={240}
                      autoFocus
                    />
                    <button
                      type="submit"
                      className="cust-danger"
                      disabled={
                        !blockedReason.trim() ||
                        busy ||
                        !onboardingAuthorityKnown
                      }
                    >
                      {t("onboarding.registerBlock")}
                    </button>
                    <button
                      type="button"
                      className="cust-ghost"
                      onClick={() => setBlockingStep(null)}
                    >
                      {t("onboarding.cancel")}
                    </button>
                  </form>
                )}
              </div>
              {!closed && blockingStep !== item.key && (
                <div className="onboarding-step-actions">
                  {item.status !== "COMPLETED" && destination.target && <button type="button" className="cust-ghost"
                    disabled={navigationBlocked || busy || !online || !onboardingAuthorityKnown} onClick={() => configure(item)}>{t("onboarding.navigation.configure")}</button>}
                  {item.status === "PENDING" && (
                    <button
                      className="cust-ghost"
                      onClick={() =>
                        step.mutate({ key: item.key, status: "IN_PROGRESS" })
                      }
                      disabled={busy || !onboardingAuthorityKnown}
                    >
                      <CircleDot size={14} /> {t("onboarding.stepStart")}
                    </button>
                  )}
                  {item.status !== "COMPLETED" && (
                    <button
                      className="cust-primary"
                      onClick={() => verify.mutate(item.key)}
                      disabled={busy || !onboardingAuthorityKnown}
                    >
                      <Check size={14} /> {t("onboarding.stepVerify")}
                    </button>
                  )}
                  {item.status !== "COMPLETED" && (
                    <button
                      className="cust-ghost"
                      onClick={() => {
                        setBlockingStep(item.key);
                        setBlockedReason(item.blockedReason ?? "");
                      }}
                      disabled={busy || !onboardingAuthorityKnown}
                    >
                      <Ban size={14} /> {t("onboarding.stepBlock")}
                    </button>
                  )}
                  {!item.required && item.status !== "COMPLETED" && (
                    <button
                      className="cust-ghost"
                      onClick={() =>
                        step.mutate({ key: item.key, status: "SKIPPED" })
                      }
                      disabled={busy || !onboardingAuthorityKnown}
                    >
                      <SkipForward size={14} /> {t("onboarding.stepSkip")}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {run.status === "READY" && (
        <section className="onboarding-ready">
          <Flag size={24} aria-hidden="true" />
          <div>
            <strong>{t("onboarding.ready.title")}</strong>
            <p>{t("onboarding.ready.body")}</p>
          </div>
          <button
            className="cust-primary"
            onClick={() => complete.mutate()}
            disabled={complete.isPending || !onboardingAuthorityKnown}
          >
            <CheckCircle2 size={15} />{" "}
            {complete.isPending
              ? t("onboarding.ready.finishing")
              : t("onboarding.ready.cta")}
          </button>
        </section>
      )}
    </section>
  );

  return (
    <RemoteDataBoundary
      state={onboardingState}
      updatedAt={query.dataUpdatedAt}
      surface="onboarding"
      onRetry={() => query.refetch()}
      blockInteractionWhenStale
    >
      {runContent}
    </RemoteDataBoundary>
  );
}

function stepIcon(status: OnboardingStepStatus) {
  if (status === "COMPLETED") return CheckCircle2;
  if (status === "BLOCKED") return AlertTriangle;
  if (status === "IN_PROGRESS") return CircleDot;
  if (status === "SKIPPED") return SkipForward;
  return Circle;
}

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

function runStatus(t: Translator, value: OnboardingRun["status"]) {
  return t(
    (
      {
        NOT_STARTED: "onboarding.runStatus.notStarted",
        IN_PROGRESS: "onboarding.runStatus.inProgress",
        BLOCKED: "onboarding.runStatus.blocked",
        READY: "onboarding.runStatus.ready",
        COMPLETED: "onboarding.runStatus.completed",
        CANCELLED: "onboarding.runStatus.cancelled",
      } as const
    )[value],
  );
}

function stepDescription(t: Translator, key: string) {
  const descriptionKey = (
    {
      business_profile: "onboarding.steps.businessProfile",
      branch_operations: "onboarding.steps.branchOperations",
      catalog: "onboarding.steps.catalog",
      team_access: "onboarding.steps.teamAccess",
      payments_setup: "onboarding.steps.paymentsSetup",
      fiscal_setup: "onboarding.steps.fiscalSetup",
      pos_integration: "onboarding.steps.posIntegration",
      impact_baseline: "onboarding.steps.impactBaseline",
      go_live_review: "onboarding.steps.goLiveReview",
    } as Record<string, string>
  )[key];
  return descriptionKey ? t(descriptionKey) : t("onboarding.steps.fallback");
}

function formatDate(value: string) {
  return formatBranchDate(value);
}

function formatDateTime(value: string) {
  return formatBranchDateTime(value);
}

function evidenceSummary(value: unknown) {
  if (!value || Array.isArray(value) || typeof value !== "object") return null;
  const summary = (value as { summary?: unknown }).summary;
  return typeof summary === "string" && summary.trim() ? summary : null;
}
