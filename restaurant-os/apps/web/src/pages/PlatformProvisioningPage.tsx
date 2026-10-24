import { platformDate } from "./platform-page-model";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  api,
  ApiError,
  newIdempotencyKey,
  type PlatformProvisionResult,
} from "../lib/api";
import { useAuth } from "../auth/use-auth";
import {
  clearProvisionRunKey,
  readProvisionRunKey,
  resolveProvisionRunKey,
  type ProvisionRunRecord,
} from "../lib/provision-run-key";
import {
  canRequestProvisionRollback,
  provisionRollbackOutcome,
  ROLLBACK_REASON_MAX,
} from "../lib/provision-rollback";
import {
  invalidatePlatformPortfolioQueries,
  invalidatePlatformTenantQueries,
} from "../lib/platform-query-keys";
import {
  Button,
  ConfirmDialog,
  Field,
  Input,
  Textarea,
  Toggle,
} from "../ui/components";
import { DialogPresence } from "../ui/dialog-presence";
import {
  CopyLinkButton,
  PlatformLink,
  type PlatformNavigate,
} from "./platform-page-shared";
import { platformTenantTabPath } from "../lib/platform-tenant-route";
import { usePlatformSecretScope } from "./use-platform-secret-scope";
import { evaluatePassword } from "../lib/privileged-password-policy.js";

const empty = {
  name: "",
  ownerName: "",
  ownerEmail: "",
  branchName: "",
  ownerPassword: "",
  ownerPasswordRequireChange: true,
};
function runStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}
type Run = Awaited<ReturnType<typeof api.platformProvisionRun>>;
function payloadRun(error: unknown) {
  const value = error instanceof ApiError ? error.payload : null;
  return value &&
    typeof value === "object" &&
    "code" in value &&
    value.code === "PROVISION_OWNER_EMAIL_TAKEN" &&
    "onboardingRunId" in value &&
    typeof value.onboardingRunId === "string"
    ? value.onboardingRunId
    : null;
}
export function PlatformProvisioningPage({
  token,
  active,
  navigate,
  requestedRunId,
  expectedTenantId,
}: {
  token: string;
  active: boolean;
  navigate: PlatformNavigate;
  requestedRunId?: string | null;
  expectedTenantId?: string | null;
}) {
  const { t, i18n } = useTranslation();
  const auth = useAuth();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(empty);
  const [step, setStep] = useState(0);
  const [ownerPasswordOpen, setOwnerPasswordOpen] = useState(false);
  const [busy, setBusy] = useState<"create" | "lookup" | "rollback" | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<
    | (PlatformProvisionResult & {
        passwordSet: boolean;
        passwordProvisional: boolean;
      })
    | null
  >(null);
  const currentRun = useRef<ProvisionRunRecord | null>(
    readProvisionRunKey(runStorage(), auth.user?.id ?? ""),
  );
  const [pendingRunId, setPendingRunId] = useState<string | null>(
    currentRun.current?.onboardingRunId ?? null,
  );
  const [lookupId, setLookupId] = useState(
    currentRun.current?.onboardingRunId ?? "",
  );
  const [conflictRun, setConflictRun] = useState<string | null>(null);
  const [foundRun, setFoundRun] = useState<Run | null>(null);
  const [runVerdict, setRunVerdict] = useState<string | null>(null);
  const [rollbackReason, setRollbackReason] = useState("");
  const [rollbackConfirming, setRollbackConfirming] = useState(false);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
  const [rollbackUncertain, setRollbackUncertain] = useState(false);
  const rollbackAttempt = useRef<{
    runId: string;
    tenantId: string;
    name: string;
    reason: string;
    key: string;
  } | null>(null);
  const sensitiveBody = useRef<{ ownerPassword?: string } | null>(null);
  const scope = usePlatformSecretScope(expectedTenantId ?? "new", clearLocal);
  function clearLocal(reason?: "context" | "close") {
    if (sensitiveBody.current) sensitiveBody.current.ownerPassword = undefined;
    setForm((previous) => ({ ...previous, ownerPassword: "" }));
    setOwnerPasswordOpen(false);
    setCreated(null);
    setBusy(null);
    setRollbackConfirming(false);
    if (rollbackAttempt.current) setRollbackUncertain(true);
    if (reason === "context") {
      setForm(empty);
      setStep(0);
      setError(null);
      setPendingRunId(currentRun.current?.onboardingRunId ?? null);
      setLookupId(currentRun.current?.onboardingRunId ?? "");
      setConflictRun(null);
      setFoundRun(null);
      setRunVerdict(null);
      setRollbackReason("");
      setRollbackNotice(null);
      setRollbackUncertain(!!rollbackAttempt.current);
    }
  }
  const { discard } = scope;
  useEffect(() => {
    if (!active) discard();
  }, [active, discard]);
  useLayoutEffect(() => {
    if (requestedRunId && active) {
      discard();
      setLookupId(requestedRunId);
      setFoundRun(null);
      setRunVerdict(null);
    }
  }, [requestedRunId, active, discard]);
  const validDetails =
    !!form.name.trim() &&
    !!form.ownerName.trim() &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.ownerEmail.trim());
  const ownerPasswordEvaluation = evaluatePassword(form.ownerPassword, {
    privileged: true,
  });
  const validPassword =
    !ownerPasswordOpen ||
    form.ownerPassword.trim().length === 0 ||
    ownerPasswordEvaluation.canSubmit;
  function change(field: keyof typeof empty, value: string | boolean) {
    setForm((previous) => ({ ...previous, [field]: value }));
    setCreated(null);
    if (step > 1) setStep(0);
  }
  async function provisionTenant() {
    if (!validDetails || !validPassword || busy || rollbackUncertain) return;
    const attempt = scope.begin();
    if (!attempt) return;
    const run = resolveProvisionRunKey(runStorage(), form, {
      actorScope: scope.actorScope,
      previous: currentRun.current,
    });
    currentRun.current = run;
    setPendingRunId(run.onboardingRunId);
    setLookupId(run.onboardingRunId);
    const initialPassword = ownerPasswordOpen ? form.ownerPassword.trim() : "";
    const body = {
      name: form.name.trim(),
      ownerName: form.ownerName.trim(),
      ownerEmail: form.ownerEmail.trim(),
      branchName: form.branchName.trim() || undefined,
      onboardingRunId: run.onboardingRunId,
      ...(initialPassword
        ? {
            ownerPassword: initialPassword,
            ownerPasswordRequireChange: form.ownerPasswordRequireChange,
          }
        : {}),
    };
    const hadPassword = !!initialPassword,
      provisional = form.ownerPasswordRequireChange;
    sensitiveBody.current = body;
    setBusy("create");
    setCreated(null);
    setError(null);
    setConflictRun(null);
    setFoundRun(null);
    setRunVerdict(null);
    try {
      const result = await api.provisionTenant(token, body, {
        signal: attempt.signal,
      });
      if (!attempt.current()) return;
      if (result.onboardingRunId !== run.onboardingRunId)
        throw new Error(t("platformPage.redesign.identityMismatch"));
      setCreated({
        ...result,
        passwordSet: hadPassword && !result.replayed,
        passwordProvisional: provisional,
      });
      setStep(3);
      setForm(empty);
      setOwnerPasswordOpen(false);
      setPendingRunId(null);
      currentRun.current = null;
      clearProvisionRunKey(runStorage());
    } catch (err) {
      if (!attempt.current()) return;
      setForm((previous) => ({ ...previous, ownerPassword: "" }));
      setStep(3);
      setConflictRun(payloadRun(err));
      setError(
        err instanceof ApiError && err.status > 0 && err.status < 500
          ? err.message
          : t("platformPage.redesign.uncertain"),
      );
    } finally {
      body.ownerPassword = undefined;
      sensitiveBody.current = null;
      void invalidatePlatformPortfolioQueries(queryClient);
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  async function inspectPendingRun(id = lookupId) {
    if (!id.trim()) return;
    const attempt = scope.begin();
    if (!attempt) return;
    setBusy("lookup");
    setFoundRun(null);
    setRunVerdict(null);
    try {
      const run = await api.platformProvisionRun(token, id.trim(), {
        signal: attempt.signal,
      });
      if (!attempt.current()) return;
      if (
        run.onboardingRunId !== id.trim() ||
        (expectedTenantId && run.tenantId !== expectedTenantId)
      ) {
        setRunVerdict(t("platformPage.redesign.identityMismatch"));
        return;
      }
      setFoundRun(run);
      setRunVerdict(
        t("platformPage.accounts.provision.runFound", {
          name: run.tenantName,
          email: run.ownerEmail,
        }),
      );
      void invalidatePlatformPortfolioQueries(queryClient);
    } catch (err) {
      if (attempt.current())
        setRunVerdict(
          err instanceof ApiError && err.status === 404
            ? t("platformPage.redesign.runNotFound")
            : err instanceof ApiError
              ? err.message
              : t("platformPage.redesign.readError"),
        );
    } finally {
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  async function rollbackRun() {
    if (
      (!foundRun && !rollbackAttempt.current) ||
      (!rollbackUncertain && !canRequestProvisionRollback(rollbackReason))
    )
      return;
    const attempt = scope.begin();
    if (!attempt) return;
    const snapshot =
      rollbackUncertain && rollbackAttempt.current
        ? rollbackAttempt.current
        : {
            runId: foundRun!.onboardingRunId,
            tenantId: foundRun!.tenantId,
            name: foundRun!.tenantName,
            reason: rollbackReason.trim(),
            key: newIdempotencyKey(),
          };
    rollbackAttempt.current = snapshot;
    setBusy("rollback");
    setRollbackConfirming(false);
    setRollbackNotice(null);
    try {
      const result = await api.platformRollbackProvisionRun(
        token,
        snapshot.runId,
        snapshot.reason,
        { idempotencyKey: snapshot.key, signal: attempt.signal },
      );
      if (!attempt.current()) return;
      if (
        !result ||
        result.onboardingRunId !== snapshot.runId ||
        result.tenantId !== snapshot.tenantId ||
        result.status !== "ROLLED_BACK" ||
        (result.alreadyRolledBack && result.deleted !== null) ||
        typeof result.alreadyRolledBack !== "boolean" ||
        typeof result.rolledBackAt !== "string" ||
        Number.isNaN(Date.parse(result.rolledBackAt)) ||
        (result.deleted !== null &&
          (!result.deleted ||
            ![
              result.deleted.users,
              result.deleted.branches,
              result.deleted.subscriptions,
              result.deleted.onboardingRuns,
            ].every((value) => Number.isInteger(value) && value >= 0)))
      )
        throw new Error(t("platformPage.redesign.identityMismatch"));
      const outcome = provisionRollbackOutcome(result);
      setRollbackNotice(
        t(outcome.messageKey, {
          name: snapshot.name,
          users: outcome.deleted?.users ?? 0,
          branches: outcome.deleted?.branches ?? 0,
        }),
      );
      setRollbackUncertain(false);
      rollbackAttempt.current = null;
      setFoundRun(null);
      setRollbackReason("");
      if (currentRun.current?.onboardingRunId === snapshot.runId) {
        clearProvisionRunKey(runStorage());
        currentRun.current = null;
      }
      setPendingRunId(null);
      void invalidatePlatformPortfolioQueries(queryClient);
      void invalidatePlatformTenantQueries(queryClient, {
        tenantId: snapshot.tenantId,
        effect: "people",
      });
    } catch (err) {
      if (attempt.current()) {
        setRollbackUncertain(
          (previous) =>
            previous ||
            !(err instanceof ApiError) ||
            err.status === 0 ||
            err.status >= 500 ||
            (!!err.payload &&
              typeof err.payload === "object" &&
              "code" in err.payload &&
              String(err.payload.code).startsWith("IDEMPOTENCY_")),
        );
        setRollbackNotice(
          err instanceof ApiError && err.status > 0 && err.status < 500
            ? err.message
            : t("platformPage.redesign.uncertain"),
        );
      }
    } finally {
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  return (
    <div className="pa-provision" data-platform-page="new">
      <ol
        className="pa-steps"
        aria-label={t("platformPage.redesign.newClient")}
      >
        {["dataStep", "accessStep", "reviewStep", "resultStep"].map(
          (key, index) => (
            <li key={key} aria-current={step === index ? "step" : undefined}>
              <span>{index + 1}</span>
              {t(`platformPage.redesign.${key}`)}
            </li>
          ),
        )}
      </ol>
      {step < 3 && (
        <form
          className="pa-panel pa-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (step < 2) setStep(step + 1);
            else void provisionTenant();
          }}
        >
          <fieldset disabled={!!busy || scope.blocked || rollbackUncertain}>
            {step === 0 && (
              <>
                <h2>{t("platformPage.redesign.dataStep")}</h2>
                <p>{t("platformPage.accounts.provision.sub")}</p>
                <div className="pa-form-grid">
                  <Input
                    label={t("platformPage.accounts.provision.nameLabel")}
                    required
                    value={form.name}
                    onChange={(e) => change("name", e.target.value)}
                  />
                  <Input
                    label={t("platformPage.accounts.provision.branchLabel")}
                    value={form.branchName}
                    placeholder={t(
                      "platformPage.accounts.provision.branchPlaceholder",
                    )}
                    onChange={(e) => change("branchName", e.target.value)}
                  />
                  <Input
                    label={t("platformPage.accounts.provision.ownerNameLabel")}
                    required
                    value={form.ownerName}
                    onChange={(e) => change("ownerName", e.target.value)}
                  />
                  <Input
                    label={t("platformPage.accounts.provision.emailLabel")}
                    type="email"
                    required
                    value={form.ownerEmail}
                    onChange={(e) => change("ownerEmail", e.target.value)}
                  />
                </div>
              </>
            )}
            {step === 1 && (
              <>
                <h2>{t("platformPage.redesign.accessStep")}</h2>
                <p>{t("platformPage.accounts.provision.note")}</p>
                <Toggle
                  checked={ownerPasswordOpen}
                  onChange={(checked) => {
                    setOwnerPasswordOpen(checked);
                    if (!checked)
                      setForm((previous) => ({
                        ...previous,
                        ownerPassword: "",
                      }));
                  }}
                  label={t("platformPage.accounts.provision.setPasswordNow")}
                  description={t(
                    "platformPage.accounts.provision.setPasswordNowHint",
                  )}
                />
                {ownerPasswordOpen && (
                  <>
                    <Input
                      label={t("platformPage.accounts.provision.passwordLabel")}
                      type="password"
                      autoComplete="new-password"
                      hint={t(
                        `platformPage.accounts.password.strength.${ownerPasswordEvaluation.level}`,
                      )}
                      value={form.ownerPassword}
                      onChange={(e) => change("ownerPassword", e.target.value)}
                    />
                    <Toggle
                      checked={form.ownerPasswordRequireChange}
                      onChange={(checked) =>
                        change("ownerPasswordRequireChange", checked)
                      }
                      label={t(
                        "platformPage.accounts.password.mustChangeLabel",
                      )}
                      description={t(
                        "platformPage.accounts.provision.requireChangeHint",
                      )}
                    />
                    <p>
                      {t("platformPage.accounts.provision.passwordCoexists")}
                    </p>
                  </>
                )}
              </>
            )}
            {step === 2 && (
              <>
                <h2>{t("platformPage.redesign.reviewStep")}</h2>
                <p>{t("platformPage.redesign.reviewProvision")}</p>
                <dl className="pa-facts">
                  <div>
                    <dt>{t("platformPage.accounts.provision.nameLabel")}</dt>
                    <dd>{form.name}</dd>
                  </div>
                  <div>
                    <dt>{t("platformPage.accounts.provision.branchLabel")}</dt>
                    <dd>
                      {form.branchName ||
                        t("platformPage.accounts.provision.branchPlaceholder")}
                    </dd>
                  </div>
                  <div>
                    <dt>
                      {t("platformPage.accounts.provision.ownerNameLabel")}
                    </dt>
                    <dd>{form.ownerName}</dd>
                  </div>
                  <div>
                    <dt>{t("platformPage.accounts.provision.emailLabel")}</dt>
                    <dd>{form.ownerEmail}</dd>
                  </div>
                </dl>
                <p>
                  {t(
                    ownerPasswordOpen && form.ownerPassword
                      ? "platformPage.accounts.provision.passwordCoexists"
                      : "platformPage.accounts.provision.note",
                  )}
                </p>
              </>
            )}
            <div className="pa-actions">
              {step > 0 && (
                <Button onClick={() => setStep(step - 1)}>
                  {t("platformPage.redesign.previous")}
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                disabled={!validDetails || !validPassword}
              >
                {t(
                  busy
                    ? "platformPage.accounts.provision.provisioning"
                    : step === 2
                      ? "platformPage.accounts.provision.cta"
                      : "platformPage.redesign.next",
                )}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
      {error && (
        <p className="pa-note is-error" role="alert">
          {error}
        </p>
      )}
      {created && (
        <section className="pa-panel">
          <h2>{t("platformPage.redesign.delivery")}</h2>
          <p role="status">
            {t(
              created.replayed
                ? "platformPage.accounts.provision.recovered"
                : "platformPage.accounts.provision.created",
              { name: `${created.name} (${created.ownerEmail})` },
            )}
          </p>
          {created.passwordSet && (
            <p>
              {t(
                created.passwordProvisional
                  ? "platformPage.accounts.provision.passwordSetProvisional"
                  : "platformPage.accounts.provision.passwordSetPermanent",
              )}
            </p>
          )}
          {created.activation?.notice && (
            <p>
              {t(
                created.activation.notice.status === "SENT"
                  ? "platformPage.redesign.deliverySent"
                  : "platformPage.redesign.deliveryOther",
                created.activation.notice,
              )}
            </p>
          )}
          {created.activation ? (
            <div className="pc-action-link">
              <p>
                {t("platformPage.accounts.provision.inviteReady", {
                  date: platformDate(
                    created.activation.expiresAt,
                    i18n.language,
                  ),
                })}
              </p>
              <code>{created.activation.actionUrl}</code>
              <CopyLinkButton
                value={created.activation.actionUrl}
                label={t("platformPage.accounts.provision.copyInvite")}
              />
            </div>
          ) : (
            <p>{t("platformPage.accounts.provision.noInviteNeeded")}</p>
          )}
          <PlatformLink
            href={platformTenantTabPath(created.id, "onboarding")}
            navigate={navigate}
          >
            {t("platformPage.redesign.onboarding")}
          </PlatformLink>
        </section>
      )}
      {step === 3 && (
        <Button
          onClick={() => {
            setCreated(null);
            setError(null);
            setStep(0);
          }}
        >
          {t(
            pendingRunId
              ? "platformPage.redesign.retryExact"
              : "platformPage.redesign.newClient",
          )}
        </Button>
      )}
      {pendingRunId && (
        <p className="pa-note">
          {t("platformPage.accounts.provision.runPending", {
            id: pendingRunId,
          })}
        </p>
      )}
      {conflictRun && (
        <section className="pa-panel">
          <p>{t("platformPage.redesign.conflictRun", { id: conflictRun })}</p>
          <Button
            disabled={!!busy}
            onClick={() => {
              setLookupId(conflictRun);
              void inspectPendingRun(conflictRun);
            }}
          >
            {t("platformPage.redesign.inspectConflict")}
          </Button>
        </section>
      )}
      <section className="pa-panel pa-form">
        <h2>{t("platformPage.redesign.journal")}</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void inspectPendingRun();
          }}
        >
          <Input
            label={t("platformPage.redesign.runId")}
            value={lookupId}
            disabled={!!busy || rollbackUncertain}
            onChange={(event) => {
              setLookupId(event.target.value);
              setFoundRun(null);
              setRunVerdict(null);
            }}
          />
          <Button
            type="submit"
            disabled={!lookupId.trim() || !!busy || scope.blocked}
          >
            {t(
              busy === "lookup"
                ? "platformPage.accounts.provision.runChecking"
                : "platformPage.accounts.provision.runCheck",
            )}
          </Button>
        </form>
        {runVerdict && <p role="status">{runVerdict}</p>}
        {foundRun && (
          <>
            <dl className="pa-facts">
              <div>
                <dt>{t("platformPage.redesign.client")}</dt>
                <dd>{foundRun.tenantName}</dd>
              </div>
              <div>
                <dt>{t("platformPage.accounts.provision.emailLabel")}</dt>
                <dd>{foundRun.ownerEmail}</dd>
              </div>
              <div>
                <dt>{t("platformPage.redesign.runId")}</dt>
                <dd>{foundRun.onboardingRunId}</dd>
              </div>
            </dl>
            <PlatformLink
              href={platformTenantTabPath(foundRun.tenantId, "onboarding")}
              navigate={navigate}
            >
              {t("platformPage.redesign.open")}
            </PlatformLink>
            {!rollbackUncertain && foundRun.status !== "ROLLED_BACK" && (
              <>
                <p>{t("platformPage.accounts.provision.rollbackHint")}</p>
                <Field
                  label={t(
                    "platformPage.accounts.provision.rollbackReasonLabel",
                  )}
                  htmlFor="pa-rollback-reason"
                >
                  <Textarea
                    id="pa-rollback-reason"
                    value={rollbackReason}
                    maxLength={ROLLBACK_REASON_MAX}
                    disabled={!!busy || rollbackUncertain}
                    onChange={(event) => setRollbackReason(event.target.value)}
                  />
                </Field>
                <Button
                  variant="danger"
                  disabled={
                    !!busy ||
                    scope.blocked ||
                    (!rollbackUncertain &&
                      !canRequestProvisionRollback(rollbackReason))
                  }
                  onClick={() => {
                    if (rollbackUncertain) void rollbackRun();
                    else setRollbackConfirming(true);
                  }}
                >
                  {t(
                    rollbackUncertain
                      ? "platformPage.redesign.retryExact"
                      : "platformPage.accounts.provision.rollbackCta",
                  )}
                </Button>
              </>
            )}
          </>
        )}
        {rollbackUncertain && rollbackAttempt.current && (
          <div className="pa-note">
            <p>
              {t("platformPage.redesign.uncertain")} ·{" "}
              {rollbackAttempt.current.name} · {rollbackAttempt.current.runId}
            </p>
            <p>{rollbackAttempt.current.reason}</p>
            <Button
              disabled={!!busy || scope.blocked}
              onClick={() => void rollbackRun()}
            >
              {t("platformPage.redesign.retryExact")}
            </Button>
          </div>
        )}
        {rollbackNotice && <p role="status">{rollbackNotice}</p>}
      </section>
      <DialogPresence>
        {rollbackConfirming && foundRun && (
          <ConfirmDialog
            tone="danger"
            title={t("platformPage.accounts.provision.rollbackConfirmTitle")}
            description={t(
              "platformPage.accounts.provision.rollbackConfirmBody",
              { name: foundRun.tenantName, email: foundRun.ownerEmail },
            )}
            consequences={[
              t("platformPage.accounts.provision.rollbackWipesAccount"),
              t("platformPage.accounts.provision.rollbackInviteDies"),
              t("platformPage.accounts.provision.rollbackRefusesLife"),
              t("platformPage.accounts.provision.rollbackFootnote"),
            ]}
            confirmLabel={t(
              "platformPage.accounts.provision.rollbackConfirmAction",
            )}
            onClose={() => setRollbackConfirming(false)}
            onConfirm={() => void rollbackRun()}
          />
        )}
      </DialogPresence>
    </div>
  );
}
