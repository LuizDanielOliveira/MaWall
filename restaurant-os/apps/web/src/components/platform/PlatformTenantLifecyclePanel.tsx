import { useQuery } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/use-auth";
import {
  api,
  type TenantAnonymizationRemainder,
  type TenantLifecycleAction,
  type TenantLifecyclePreview,
} from "../../lib/api";
import { authenticationContextReady } from "../../lib/authentication-transition";
import { authorizationFingerprint } from "../../lib/authorization-session";
import { operatorErrorMessage } from "../../lib/operator-error";
import { platformQueryKeys } from "../../lib/platform-query-keys";
import { Button, Input, Textarea, Toggle } from "../../ui/components";
import { PlatformCommandFeedback } from "./PlatformCommandFeedback";
import { usePlatformReadDenied } from "./platform-panel-read";
import type {
  PlatformCommandAttempt,
  PlatformCommandController,
} from "./use-platform-command-attempt";

type Props = {
  token: string;
  tenantId: string;
  commands: PlatformCommandController;
};
const actionKeys = {
  SUSPEND: "suspend",
  RESUME: "resume",
  DEACTIVATE: "deactivate",
  ANONYMIZE: "anonymize",
} as const;
const stateKeys = {
  ACTIVE: "stateActive",
  SUSPENDED: "stateSuspended",
  INACTIVE: "stateInactive",
  ANONYMIZED: "stateAnonymized",
} as const;
const liveKeys = {
  openCashRegisters: "openRegisters",
  openTableSessions: "openSessions",
  paidPublicOrderTickets: "paidTickets",
  paidDeliveriesInFlight: "paidDeliveries",
} as const;
const blockerKeys: Record<string, string> = {
  TENANT_LIFECYCLE_OPEN_CASH_REGISTER: "openRegisters",
  TENANT_LIFECYCLE_OPEN_TABLE_SESSION: "openSessions",
  TENANT_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD: "legalHolds",
};

/** The shared controller owns command/session continuations; this component owns only its read and draft. */
export default function PlatformTenantLifecyclePanel(props: Props) {
  const auth = useAuth();
  const { t } = useTranslation();
  const allowed = Boolean(
    auth.token &&
    auth.user?.isSuperAdmin &&
    !auth.user.supportSession &&
    !auth.loading &&
    authenticationContextReady(auth.user),
  );
  const owner = `${auth.sessionVersion}:${auth.authorizationIdentity}:${auth.user ? authorizationFingerprint(auth.user) : ""}`;
  if (!allowed)
    return <p role="status">{t("platformPage.lifecycle.denied")}</p>;
  return (
    <LifecyclePanel
      key={`${owner}:${props.tenantId}`}
      {...props}
      readScope={`${auth.sessionVersion}:${auth.authorizationIdentity}`}
    />
  );
}

function LifecyclePanel({
  token,
  tenantId,
  commands,
  readScope,
}: Props & { readScope: string }) {
  const { t, i18n } = useTranslation();
  const copy = (key: string) => t(`platformPage.lifecycle.${key}`);
  const headingId = useId();
  const surfaceKey = `lifecycle:${tenantId}`;
  const state = commands.getTenantState(tenantId);
  const authorityAllowed = state.canReview || Boolean(state.conflict);
  const queryKey = [...platformQueryKeys.lifecycle(tenantId), readScope];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api.platformTenantLifecycle(token, tenantId, { signal }),
    retry: false,
    staleTime: 30_000,
    enabled: authorityAllowed,
  });
  const [selection, setSelection] = useState<{
    action: TenantLifecycleAction;
    preview: TenantLifecyclePreview;
  } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [reason, setReason] = useState("");
  const [force, setForce] = useState(false);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const generation = useRef(0);
  const alive = useRef(false);
  const formHeading = useRef<HTMLHeadingElement>(null);
  const latest = state.attempts
    .filter((attempt) => attempt.surfaceKey === surfaceKey)
    .at(-1);
  const reviewed = reviewId
    ? state.attempts.find(
        (attempt) => attempt.id === reviewId && attempt.phase === "review",
      )
    : undefined;
  const deniedRead = usePlatformReadDenied(query, queryKey, [401, 403, 404]);
  const denied = !authorityAllowed || deniedRead;
  const preview = denied ? undefined : query.data;
  const step = selection?.preview.steps.find(
    (entry) => entry.action === selection.action,
  );
  const ready = Boolean(
    preview && !query.isError && !query.isFetching && state.canReview,
  );
  const date = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(i18n.language, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(new Date(value))
      : copy("noChange");

  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
      commands.invalidateSurface(surfaceKey);
    };
  }, [commands, surfaceKey]);
  useLayoutEffect(() => {
    if (selection) formHeading.current?.focus();
  }, [selection]);
  useLayoutEffect(() => {
    if (denied) {
      generation.current++;
      commands.invalidateSurface(surfaceKey);
      setSelection(null);
      setConfirmation("");
      setReason("");
      setForce(false);
      setReviewId(null);
    }
  }, [denied, commands, surfaceKey]);

  function resetDraft() {
    setSelection(null);
    setConfirmation("");
    setReason("");
    setForce(false);
    setReviewId(null);
    setInvalid(false);
  }
  function editDraft() {
    if (reviewId) commands.cancelUnsentReview(reviewId);
    setReviewId(null);
    setInvalid(false);
  }
  async function choose(action: TenantLifecycleAction) {
    if (!ready || choosing) return;
    const ticket = ++generation.current;
    commands.invalidateSurface(surfaceKey);
    resetDraft();
    setChoosing(true);
    const result = await query.refetch();
    if (!alive.current || generation.current !== ticket) return;
    setChoosing(false);
    if (
      result.isError ||
      !result.data ||
      result.data.tenant.id !== tenantId ||
      !commands.getTenantState(tenantId).canReview
    )
      return;
    const selected = result.data.steps.find((entry) => entry.action === action);
    if (!selected?.available) return;
    setSelection({ action, preview: result.data });
  }
  function review() {
    if (
      !selection ||
      !step ||
      !ready ||
      !step.available ||
      (step.blockedBy.length > 0 &&
        !(step.action === "SUSPEND" && step.overridable && force)) ||
      confirmation !== step.confirmation ||
      reason.trim().length < 10 ||
      reason.trim().length > 500
    ) {
      setInvalid(true);
      return;
    }
    const input = {
      surfaceKey,
      target: { tenantId },
      body: { confirmation, reason: reason.trim() },
    };
    const attempt =
      selection.action === "SUSPEND"
        ? commands.review("lifecycle.suspend", {
            ...input,
            body: { ...input.body, ...(force ? { force: true } : {}) },
          })
        : selection.action === "RESUME"
          ? commands.review("lifecycle.resume", input)
          : selection.action === "DEACTIVATE"
            ? commands.review("lifecycle.deactivate", input)
            : commands.review("lifecycle.anonymize", input);
    if (attempt) {
      setReviewId(attempt.id);
      setInvalid(false);
    }
  }
  function submit() {
    if (!reviewed || !selection || !ready) return;
    void commands.submitReviewed(reviewed.id);
    resetDraft();
  }
  function cancel() {
    generation.current++;
    commands.invalidateSurface(surfaceKey);
    resetDraft();
    setChoosing(false);
  }

  return (
    <section className="platform-lifecycle" aria-labelledby={headingId}>
      <header className="platform-lifecycle-header">
        <div>
          <h2 id={headingId}>{copy("title")}</h2>
          <p>{copy("subtitle")}</p>
        </div>
        <Button
          variant="secondary"
          disabled={query.isFetching}
          onClick={() => {
            cancel();
            void query.refetch();
          }}
        >
          {copy("refresh")}
        </Button>
      </header>
      <div role="status" className="platform-lifecycle-read-state">
        {denied
          ? copy("denied")
          : query.isPending
            ? copy("loading")
            : query.isError
              ? operatorErrorMessage(query.error, t, copy("unknown"))
              : query.isFetching
                ? copy("loading")
                : null}
      </div>
      {query.isError && preview && <p>{copy("previous")}</p>}
      {preview && (
        <>
          <div className="platform-lifecycle-identity">
            <h3>{preview.tenant.name}</h3>
            <p>
              {preview.tenant.slug} · <code>{preview.tenant.id}</code>
            </p>
            <strong>{copy(stateKeys[preview.tenant.lifecycleStatus])}</strong>
            <dl>
              <div>
                <dt>{copy("changed")}</dt>
                <dd>
                  {date(preview.tenant.lifecycleChangedAt)}
                  {preview.tenant.lifecycleChangedBy
                    ? ` · ${preview.tenant.lifecycleChangedBy}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>{copy("reasonCurrent")}</dt>
                <dd>{preview.tenant.lifecycleReason ?? copy("noReason")}</dd>
              </div>
              <div>
                <dt>{copy("policy")}</dt>
                <dd>{preview.policyVersion}</dd>
              </div>
            </dl>
          </div>
          <details className="platform-lifecycle-observed">
            <summary>{copy("live")}</summary>
            <dl>
              {Object.entries(liveKeys).map(([field, key]) => (
                <div key={field}>
                  <dt>{copy(key)}</dt>
                  <dd>{preview.live[field as keyof typeof liveKeys]}</dd>
                </div>
              ))}
              <div>
                <dt>{copy("usersActive")}</dt>
                <dd>{preview.users.active}</dd>
              </div>
              <div>
                <dt>{copy("usersLocked")}</dt>
                <dd>{preview.users.lockedByPlatform}</dd>
              </div>
            </dl>
          </details>
          {preview.legalHolds.length > 0 && (
            <details className="platform-lifecycle-holds">
              <summary>
                {copy("legalHolds")} ({preview.legalHolds.length})
              </summary>
              <ul>
                {preview.legalHolds.map((hold) => (
                  <li key={hold.id}>
                    {hold.reason}
                    {hold.legalReference ? ` · ${hold.legalReference}` : ""}
                    {hold.expiresAt ? ` · ${date(hold.expiresAt)}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {preview.tenant.lifecycleStatus === "ANONYMIZED" ? (
            <p>{copy("terminal")}</p>
          ) : (
            <div className="platform-lifecycle-actions">
              {preview.steps.map((entry) => (
                <article
                  key={entry.action}
                  className={
                    entry.reversible
                      ? "platform-lifecycle-action"
                      : "platform-lifecycle-action is-destructive"
                  }
                >
                  <h3>{copy(actionKeys[entry.action])}</h3>
                  <p>{entry.warning}</p>
                  <Button
                    variant="secondary"
                    disabled={!entry.available || !ready || choosing}
                    onClick={() => void choose(entry.action)}
                  >
                    {copy("choose")}: {copy(actionKeys[entry.action])}
                  </Button>
                  {!entry.available && <small>{copy("unavailable")}</small>}
                </article>
              ))}
            </div>
          )}
          <Remainders
            entries={preview.anonymizationRemainders}
            open={selection?.action === "ANONYMIZE"}
          />
          <details className="platform-lifecycle-retention">
            <summary>{preview.deletionRefusal.message}</summary>
            <ul>
              {preview.deletionRefusal.restrictedModels.map((model) => (
                <li key={model}>{model}</li>
              ))}
            </ul>
          </details>
        </>
      )}
      {selection && step && preview && (
        <section
          className="platform-lifecycle-review"
          aria-labelledby={`${headingId}-review`}
        >
          <h3 id={`${headingId}-review`} ref={formHeading} tabIndex={-1}>
            {copy(actionKeys[selection.action])}
          </h3>
          <p>
            {selection.preview.tenant.name} · {selection.preview.tenant.slug} ·{" "}
            <code>{tenantId}</code>
          </p>
          <p>{step.warning}</p>
          {!step.reversible && <strong>{copy("irreversible")}</strong>}
          {step.blockedBy.length > 0 && (
            <div>
              <h4>{copy("blocked")}</h4>
              <ul>
                {step.blockedBy.map((entry) => (
                  <li key={entry.code}>
                    {blockerKeys[entry.code]
                      ? copy(blockerKeys[entry.code])
                      : entry.code}
                    : {entry.count}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {step.warnedBy.length > 0 && (
            <div>
              <h4>{copy("warnings")}</h4>
              <ul>
                {step.warnedBy.map((entry) => (
                  <li key={entry.code}>
                    {entry.message} ({entry.count})
                  </li>
                ))}
              </ul>
            </div>
          )}
          {step.action === "SUSPEND" &&
            step.overridable &&
            step.blockedBy.length > 0 && (
              <Toggle
                label={copy("force")}
                description={copy("forceHelp")}
                checked={force}
                disabled={!ready}
                onChange={(value) => {
                  editDraft();
                  setForce(value);
                }}
              />
            )}
          <Textarea
            label={copy("reason")}
            value={reason}
            maxLength={500}
            required
            disabled={!ready}
            onChange={(event) => {
              editDraft();
              setReason(event.target.value);
            }}
          />
          <p>
            <code className="platform-lifecycle-confirmation">
              {step.confirmation}
            </code>
          </p>
          <Input
            label={copy("confirmation")}
            value={confirmation}
            autoComplete="off"
            spellCheck={false}
            required
            disabled={!ready}
            onChange={(event) => {
              editDraft();
              setConfirmation(event.target.value);
            }}
          />
          {invalid && <p role="alert">{copy("invalid")}</p>}
          {reviewed && (
            <div className="platform-lifecycle-final-review">
              <p>{copy("reviewTarget")}</p>
              <strong>
                {selection.preview.tenant.name} ·{" "}
                {copy(actionKeys[selection.action])}
              </strong>
              <p>
                {reviewed.body && "reason" in reviewed.body
                  ? reviewed.body.reason
                  : null}
              </p>
            </div>
          )}
          <div className="platform-lifecycle-review-buttons">
            <Button variant="secondary" onClick={cancel}>
              {copy("cancel")}
            </Button>
            {reviewed ? (
              <Button disabled={!ready} onClick={submit}>
                {copy("submit")}
              </Button>
            ) : (
              <Button disabled={!ready} onClick={review}>
                {copy("review")}
              </Button>
            )}
          </div>
        </section>
      )}
      <PlatformCommandFeedback
        commands={commands}
        tenantId={tenantId}
        surfaceKey={surfaceKey}
        onRead={() => {
          cancel();
          void query.refetch();
        }}
      />
      {latest?.phase === "succeeded" &&
        latest.kind.startsWith("lifecycle.") && (
          <LifecycleReceipt attempt={latest} />
        )}
    </section>
  );
}

function Remainders({
  entries,
  open = false,
}: {
  entries: readonly TenantAnonymizationRemainder[];
  open?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <details className="platform-lifecycle-remainders" open={open}>
      <summary>
        {t("platformPage.lifecycle.preserved")} ({entries.length})
      </summary>
      <ul>
        {entries.map((entry) => (
          <li key={entry.model}>
            <strong>{entry.model}</strong> ·{" "}
            {t(
              `platformPage.lifecycle.${entry.disposition === "PRESERVE" ? "preserve" : "outOfScope"}`,
            )}
            <p>{entry.reason}</p>
            <small>
              {t("platformPage.lifecycle.fields")}:{" "}
              {entry.fields.join(", ") || t("platformPage.lifecycle.noFields")}
            </small>
          </li>
        ))}
      </ul>
    </details>
  );
}

function LifecycleReceipt({ attempt }: { attempt: PlatformCommandAttempt }) {
  const { t } = useTranslation();
  if (attempt.kind === "lifecycle.anonymize" && attempt.result) {
    const result = attempt.result;
    return (
      <section className="platform-lifecycle-receipt">
        <h3>{t("platformPage.lifecycle.receipt")}</h3>
        <p>
          {result.tenantId} · {result.anonymizedAt} · {result.policyVersion}
        </p>
        <details>
          <summary>{t("platformPage.lifecycle.affectedRows")}</summary>
          <dl>
            {Object.entries(result.affectedRows).map(([model, count]) => (
              <div key={model}>
                <dt>{model}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
        </details>
        <Remainders entries={result.remainders} />
        <p>{result.deletionRefusal.message}</p>
      </section>
    );
  }
  if (
    (attempt.kind !== "lifecycle.suspend" &&
      attempt.kind !== "lifecycle.resume" &&
      attempt.kind !== "lifecycle.deactivate") ||
    !attempt.result
  )
    return null;
  const result = attempt.result;
  return (
    <section className="platform-lifecycle-receipt">
      <h3>{t("platformPage.lifecycle.receipt")}</h3>
      <p>
        {result.tenantId} · {result.changedAt} · {result.changedBy}
      </p>
      {result.alreadyAtStep ? (
        <p>{t("platformPage.lifecycle.unchanged")}</p>
      ) : (
        <dl>
          <div>
            <dt>
              {t(
                `platformPage.lifecycle.${attempt.kind === "lifecycle.resume" ? "restoredUsers" : "lockedUsers"}`,
              )}
            </dt>
            <dd>{result.lockedUsers}</dd>
          </div>
          <div>
            <dt>{t("platformPage.lifecycle.revokedSessions")}</dt>
            <dd>{result.revokedSessions}</dd>
          </div>
          <div>
            <dt>{t("platformPage.lifecycle.cancelledSubscriptions")}</dt>
            <dd>{result.cancelledSubscriptions}</dd>
          </div>
        </dl>
      )}
      {attempt.kind === "lifecycle.resume" && !result.subscriptionRestored && (
        <p>{t("platformPage.lifecycle.subscriptionNotRestored")}</p>
      )}
      {result.nextStep && <p>{result.nextStep}</p>}
    </section>
  );
}
