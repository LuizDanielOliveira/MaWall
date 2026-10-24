import { platformDate } from "./platform-page-model";
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { KeyRound, Lock, LogIn, Mail, ShieldAlert } from "lucide-react";
import {
  api,
  ApiError,
  newIdempotencyKey,
  type PlatformPasswordChange,
  type OneTimeActionLink,
} from "../lib/api";
import { invalidatePlatformTenantQueries } from "../lib/platform-query-keys";
import { clearSessionQueryCache } from "../lib/session-query-isolation";
import { evaluatePassword } from "../lib/privileged-password-policy.js";
import {
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Modal,
  Textarea,
  Toggle,
} from "../ui/components";
import { DialogPresence } from "../ui/dialog-presence";
import { CopyLinkButton } from "./platform-page-shared";
import { usePlatformSecretScope } from "./use-platform-secret-scope";

type Person = Awaited<
  ReturnType<typeof api.platformTenantDetail>
>["users"][number];
type Target = Pick<Person, "id" | "name" | "email">;
const emptyPassword = {
  value: "",
  reason: "",
  confirmation: "",
  mustChangeOnFirstLogin: true,
};
const emptySupport = {
  ticketId: "",
  reason: "",
  consentReference: "",
  consentGranted: false,
};
function serverErrorCode(error: unknown) {
  return error instanceof ApiError &&
    error.payload &&
    typeof error.payload === "object" &&
    "code" in error.payload
    ? String(error.payload.code)
    : null;
}
function serverErrorRequirements(error: unknown): string[] {
  return error instanceof ApiError &&
    error.payload &&
    typeof error.payload === "object" &&
    "requirements" in error.payload &&
    Array.isArray(error.payload.requirements)
    ? error.payload.requirements.filter(
        (value): value is string => typeof value === "string",
      )
    : [];
}
function uncertain(error: unknown) {
  return (
    !(error instanceof ApiError) ||
    error.status === 0 ||
    error.status >= 500 ||
    serverErrorCode(error)?.startsWith("IDEMPOTENCY_") === true
  );
}
export type PlatformEmailAttempt = {
  userId: string;
  email: string;
  key: string;
  everUncertain: boolean;
  inFlight: boolean;
};
export type PlatformEmailAttempts = Map<string, PlatformEmailAttempt>;

export function PlatformPeoplePage({
  token,
  tenantId,
  users,
  supportAccessEnabled,
  emailAttempts,
}: {
  token: string;
  tenantId: string;
  users: Person[];
  supportAccessEnabled: boolean;
  emailAttempts?: PlatformEmailAttempts;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [passwordTarget, setPasswordTarget] = useState<Target | null>(null);
  const [resetTarget, setResetTarget] = useState<Target | null>(null);
  const [supportTarget, setSupportTarget] = useState<Target | null>(null);
  const [passwordDraft, setPasswordDraft] = useState(emptyPassword);
  const [supportDraft, setSupportDraft] = useState(emptySupport);
  const [passwordReceipt, setPasswordReceipt] =
    useState<PlatformPasswordChange | null>(null);
  const [passwordRequirements, setPasswordRequirements] = useState<string[]>(
    [],
  );
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionLink, setActionLink] = useState<OneTimeActionLink | null>(null);
  const localEmailAttempts = useRef<PlatformEmailAttempts>(new Map());
  const emailStore = emailAttempts ?? localEmailAttempts.current;
  const recoveredEmail = emailStore.get(tenantId);
  const [emailFor, setEmailFor] = useState<string | null>(
    recoveredEmail?.userId ?? null,
  );
  const [emailValue, setEmailValue] = useState(recoveredEmail?.email ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [emailUncertain, setEmailUncertain] = useState(!!recoveredEmail);
  const passwordBody = useRef<{ password: string } | null>(null);
  const emailAttempt = useRef<PlatformEmailAttempt | null>(
    recoveredEmail ?? null,
  );
  const scope = usePlatformSecretScope(tenantId, clearLocal);
  function clearLocal() {
    if (passwordBody.current) passwordBody.current.password = "";
    setPasswordDraft(emptyPassword);
    setSupportDraft(emptySupport);
    setPasswordTarget(null);
    setSupportTarget(null);
    setResetTarget(null);
    setPasswordReceipt(null);
    setPasswordError(null);
    setPasswordRequirements([]);
    setActionMsg(null);
    setActionLink(null);
    const pendingEmail = emailAttempt.current;
    if (pendingEmail?.inFlight) {
      pendingEmail.everUncertain = true;
      pendingEmail.inFlight = false;
    }
    const recovery = pendingEmail?.everUncertain ? pendingEmail : null;
    setEmailFor(recovery?.userId ?? null);
    setEmailValue(recovery?.email ?? "");
    setBusy(null);
    setEmailUncertain(!!recovery);
    if (!recovery) {
      emailAttempt.current = null;
      emailStore.delete(tenantId);
    }
  }
  function closeActions() {
    scope.discard();
  }
  function showError(error: unknown, key: string) {
    return uncertain(error)
      ? t("platformPage.redesign.uncertain")
      : error instanceof ApiError
        ? error.message
        : t(key);
  }
  function refresh() {
    void invalidatePlatformTenantQueries(queryClient, {
      tenantId,
      effect: "people",
    });
  }
  const passwordEvaluation = evaluatePassword(passwordDraft.value, {
    privileged: true,
  });
  const passwordReady =
    passwordEvaluation.canSubmit &&
    passwordDraft.reason.trim().length >= 12 &&
    !!passwordTarget &&
    passwordDraft.confirmation.trim().toLowerCase() ===
      passwordTarget.email.toLowerCase();
  const supportReady =
    supportDraft.ticketId.trim().length > 0 &&
    supportDraft.reason.trim().length >= 12 &&
    supportDraft.consentReference.trim().length > 0 &&
    supportDraft.consentGranted;
  const resetPending = busy === "reset";
  const setPassword = {
    isPending: busy === "password",
    mutate: ({ userId }: { userId: string }) => {
      void changePassword(userId);
    },
  };
  const impersonate = {
    isPending: busy === "support",
    mutate: (body: Parameters<typeof api.impersonate>[1]) => {
      void enterSupport(body);
    },
  };
  async function changePassword(userId: string) {
    if (!passwordReady || passwordTarget?.id !== userId) return;
    const attempt = scope.begin();
    if (!attempt) return;
    const body = {
      password: passwordDraft.value,
      reason: passwordDraft.reason.trim(),
      confirmation: passwordDraft.confirmation.trim(),
      requireChange: passwordDraft.mustChangeOnFirstLogin,
    };
    passwordBody.current = body;
    setBusy("password");
    setPasswordError(null);
    setPasswordReceipt(null);
    try {
      const result = await api.platformSetUserPassword(token, userId, body, {
        signal: attempt.signal,
      });
      if (!attempt.current()) return;
      if (
        !result.success ||
        result.userId !== userId ||
        result.tenantId !== tenantId
      )
        throw new Error(t("platformPage.redesign.identityMismatch"));
      setPasswordReceipt(result);
      setPasswordDraft(emptyPassword);
      setPasswordRequirements([]);
      refresh();
    } catch (error) {
      if (!attempt.current()) return;
      setPasswordDraft((previous) => ({ ...previous, value: "" }));
      setPasswordRequirements(
        serverErrorCode(error) === "PRIVILEGED_PASSWORD_WEAK"
          ? serverErrorRequirements(error)
          : [],
      );
      setPasswordError(
        showError(error, "platformPage.accounts.password.errors.refused"),
      );
      refresh();
    } finally {
      body.password = "";
      passwordBody.current = null;
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  async function issuePasswordResetLink(userId: string) {
    const target = users.find((person) => person.id === userId);
    if (!target) return;
    const attempt = scope.begin();
    if (!attempt) return;
    setBusy("reset");
    setActionLink(null);
    setActionMsg(null);
    try {
      const result = await api.platformPasswordResetLink(token, userId, {
        signal: attempt.signal,
      });
      if (!attempt.current()) return;
      if (result.email.toLowerCase() !== target.email.toLowerCase())
        throw new Error(t("platformPage.redesign.identityMismatch"));
      setActionLink(result);
      setActionMsg(t("platformPage.accounts.passwordReset"));
    } catch (error) {
      if (attempt.current())
        setActionMsg(
          showError(error, "platformPage.accounts.errors.resetPassword"),
        );
    } finally {
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  async function updateEmail(userId: string) {
    const attempt = scope.begin();
    if (!attempt) return;
    const body =
      emailUncertain && emailAttempt.current
        ? emailAttempt.current
        : {
            userId,
            email: emailValue.trim(),
            key: newIdempotencyKey(),
            everUncertain: false,
            inFlight: false,
          };
    emailAttempt.current = body;
    body.inFlight = true;
    emailStore.set(tenantId, body);
    setBusy("email");
    setActionMsg(null);
    try {
      const result = await api.platformUpdateEmail(
        token,
        body.userId,
        body.email,
        { idempotencyKey: body.key, signal: attempt.signal },
      );
      if (!attempt.current()) return;
      if (result.id !== body.userId)
        throw new Error(t("platformPage.redesign.identityMismatch"));
      setActionMsg(t("platformPage.accounts.emailUpdated"));
      setEmailFor(null);
      setEmailValue("");
      setEmailUncertain(false);
      emailAttempt.current = null;
      emailStore.delete(tenantId);
      refresh();
    } catch (error) {
      if (attempt.current()) {
        setActionMsg(
          showError(error, "platformPage.accounts.errors.updateEmail"),
        );
        body.everUncertain ||= uncertain(error);
        setEmailUncertain(body.everUncertain);
        if (!body.everUncertain) emailStore.delete(tenantId);
        refresh();
      }
    } finally {
      body.inFlight = false;
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  async function enterSupport(body: Parameters<typeof api.impersonate>[1]) {
    if (!supportAccessEnabled) return;
    const attempt = scope.begin();
    if (!attempt) return;
    setBusy("support");
    try {
      await api.impersonate(token, body, { signal: attempt.signal });
      if (!attempt.current()) return;
      void clearSessionQueryCache(queryClient);
      window.location.href = "/";
    } catch (error) {
      if (attempt.current())
        setActionMsg(
          showError(error, "platformPage.accounts.errors.impersonate"),
        );
    } finally {
      if (attempt.current()) setBusy(null);
      attempt.finish();
    }
  }
  function choose(
    target: Target,
    action: "password" | "reset" | "support" | "email",
  ) {
    if (busy || emailUncertain) return;
    closeActions();
    if (action === "password") setPasswordTarget(target);
    if (action === "reset") setResetTarget(target);
    if (action === "support") setSupportTarget(target);
    if (action === "email") {
      setEmailFor(target.id);
      setEmailValue(target.email);
    }
  }
  return (
    <section className="pa-people" data-platform-page="people">
      <p>{t("platformPage.redesign.readOnlyRoles")}</p>
      {!supportAccessEnabled && (
        <p className="pa-note">
          {t("platformPage.accounts.drawer.impersonateOff")}
        </p>
      )}
      {actionMsg && (
        <p role="status" className="pa-note">
          {actionMsg}
        </p>
      )}
      {actionLink && (
        <div className="pc-action-link pa-panel">
          <p>
            {t("platformPage.redesign.resetResult", {
              email: actionLink.email,
              expires: platformDate(actionLink.expiresAt, i18n.language),
            })}
          </p>
          {actionLink.notice && (
            <p>
              {t(
                actionLink.notice.status === "SENT"
                  ? "platformPage.accounts.password.noticeSent"
                  : "platformPage.accounts.password.noticeNotSent",
                actionLink.notice,
              )}
            </p>
          )}
          <code>{actionLink.actionUrl}</code>
          <CopyLinkButton
            value={actionLink.actionUrl}
            label={t("platformPage.accounts.drawer.copyResetLink")}
          />
        </div>
      )}
      {!users.length && <p>{t("platformPage.redesign.noPeople")}</p>}
      <ul className="pa-people-list">
        {users.map((person) => (
          <li className="pa-panel" key={person.id}>
            <div className="pa-person">
              <div>
                <h3>{person.name}</h3>
                <p>{person.email}</p>
                <p>
                  {person.roles.join(", ") ||
                    t("platformPage.accounts.drawer.noRole")}
                </p>
              </div>
              <Badge
                tone={
                  person.status === "ACTIVE"
                    ? "success"
                    : person.status === "BLOCKED"
                      ? "danger"
                      : "neutral"
                }
              >
                {t(
                  `platformPage.accounts.drawer.userStatus.${person.status === "ACTIVE" ? "active" : person.status === "BLOCKED" ? "blocked" : "inactive"}`,
                )}
              </Badge>
            </div>
            <div className="pa-actions">
              <Button
                disabled={
                  !!busy ||
                  scope.blocked ||
                  emailUncertain ||
                  !supportAccessEnabled
                }
                icon={<LogIn size={16} />}
                onClick={() => choose(person, "support")}
              >
                {t("platformPage.accounts.drawer.impersonate")}
              </Button>
              <Button
                disabled={!!busy || scope.blocked || emailUncertain}
                icon={<Lock size={16} />}
                onClick={() => choose(person, "password")}
              >
                {t("platformPage.accounts.drawer.setPassword")}
              </Button>
              <Button
                disabled={!!busy || scope.blocked || emailUncertain}
                icon={<KeyRound size={16} />}
                onClick={() => choose(person, "reset")}
              >
                {t("platformPage.accounts.drawer.password")}
              </Button>
              <Button
                disabled={!!busy || scope.blocked || emailUncertain}
                icon={<Mail size={16} />}
                aria-expanded={emailFor === person.id}
                onClick={() => choose(person, "email")}
              >
                {t("platformPage.accounts.drawer.email")}
              </Button>
            </div>
            {emailFor === person.id && (
              <form
                className="pa-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void updateEmail(person.id);
                }}
              >
                <Input
                  label={t("platformPage.accounts.drawer.emailLabel")}
                  type="email"
                  required
                  value={emailValue}
                  disabled={!!busy || emailUncertain}
                  onChange={(event) => setEmailValue(event.target.value)}
                />
                <div className="pa-actions">
                  <Button type="submit" disabled={!!busy || scope.blocked}>
                    {t(
                      emailUncertain
                        ? "platformPage.redesign.retryExact"
                        : "platformPage.accounts.drawer.save",
                    )}
                  </Button>
                  {!emailUncertain && (
                    <Button onClick={closeActions}>
                      {t("platformPage.common.cancel")}
                    </Button>
                  )}
                </div>
              </form>
            )}
          </li>
        ))}
      </ul>
      <DialogPresence>
        {supportTarget && (
          <Modal
            size="sm"
            icon={<LogIn size={18} />}
            title={t("platformPage.accounts.support.title")}
            subtitle={t("platformPage.accounts.support.subtitle", {
              name: supportTarget.name,
              email: supportTarget.email,
            })}
            onClose={closeActions}
            bodyClassName="pc-support-body"
            footer={
              <>
                <Button onClick={closeActions}>
                  {t("platformPage.common.cancel")}
                </Button>
                <Button
                  variant="primary"
                  icon={<LogIn size={15} />}
                  disabled={!supportReady || impersonate.isPending}
                  onClick={() => {
                    const target = supportTarget;
                    if (!target || !supportReady) return;
                    setSupportTarget(null);
                    impersonate.mutate({
                      userId: target.id,
                      reason: supportDraft.reason.trim(),
                      ticketId: supportDraft.ticketId.trim(),
                      consentGranted: true,
                      consentReference: supportDraft.consentReference.trim(),
                    });
                  }}
                >
                  {impersonate.isPending
                    ? t("platformPage.accounts.support.starting")
                    : t("platformPage.accounts.support.start")}
                </Button>
              </>
            }
          >
            <ul className="pc-support-consequences">
              <li>{t("platformPage.accounts.support.consequenceSession")}</li>
              <li>{t("platformPage.accounts.support.consequenceReadOnly")}</li>
              <li>{t("platformPage.accounts.support.consequenceAudited")}</li>
            </ul>
            <Field
              label={t("platformPage.accounts.support.ticketLabel")}
              htmlFor="pc-support-ticket"
              hint={t("platformPage.accounts.support.ticketHint")}
              required
            >
              <Input
                id="pc-support-ticket"
                value={supportDraft.ticketId}
                autoFocus
                onChange={(event) =>
                  setSupportDraft({
                    ...supportDraft,
                    ticketId: event.target.value,
                  })
                }
              />
            </Field>
            <Field
              label={t("platformPage.accounts.support.reasonLabel")}
              htmlFor="pc-support-reason"
              required
            >
              <Textarea
                id="pc-support-reason"
                rows={3}
                value={supportDraft.reason}
                onChange={(event) =>
                  setSupportDraft({
                    ...supportDraft,
                    reason: event.target.value,
                  })
                }
              />
            </Field>
            <Field
              label={t("platformPage.accounts.support.consentRefLabel")}
              htmlFor="pc-support-consent-ref"
              hint={t("platformPage.accounts.support.consentRefHint")}
              required
            >
              <Input
                id="pc-support-consent-ref"
                value={supportDraft.consentReference}
                onChange={(event) =>
                  setSupportDraft({
                    ...supportDraft,
                    consentReference: event.target.value,
                  })
                }
              />
            </Field>
            <Toggle
              checked={supportDraft.consentGranted}
              onChange={(checked) =>
                setSupportDraft({ ...supportDraft, consentGranted: checked })
              }
              label={t("platformPage.accounts.support.consentLabel")}
              description={t(
                "platformPage.accounts.support.consentDescription",
              )}
            />
          </Modal>
        )}
      </DialogPresence>

      <DialogPresence>
        {passwordTarget && (
          <Modal
            size="sm"
            icon={<Lock size={18} />}
            title={t("platformPage.accounts.password.title")}
            subtitle={t("platformPage.accounts.password.subtitle", {
              name: passwordTarget.name,
              email: passwordTarget.email,
            })}
            onClose={closeActions}
            bodyClassName="pc-password-body"
            footer={
              <>
                <Button onClick={closeActions}>
                  {passwordReceipt
                    ? t("platformPage.common.close")
                    : t("platformPage.common.cancel")}
                </Button>
                {!passwordReceipt && (
                  <Button
                    variant="danger"
                    icon={<Lock size={15} />}
                    disabled={!passwordReady || setPassword.isPending}
                    onClick={() =>
                      setPassword.mutate({ userId: passwordTarget.id })
                    }
                  >
                    {setPassword.isPending
                      ? t("platformPage.accounts.password.saving")
                      : t("platformPage.accounts.password.submit")}
                  </Button>
                )}
              </>
            }
          >
            {passwordReceipt ? (
              <>
                {passwordReceipt.hadOwnCredential ? (
                  <div className="pc-password-taken" role="alert">
                    <ShieldAlert size={16} aria-hidden="true" />
                    <span>
                      {t("platformPage.accounts.password.hadOwnCredential")}
                    </span>
                  </div>
                ) : (
                  <div className="pc-password-pending" role="status">
                    <strong>
                      {t("platformPage.accounts.password.firstCredential")}
                    </strong>
                  </div>
                )}
                <ul className="pc-support-consequences">
                  <li>
                    {passwordReceipt.notice.status === "SENT"
                      ? t("platformPage.accounts.password.noticeSent", {
                          recipient: passwordReceipt.notice.recipient,
                        })
                      : t("platformPage.accounts.password.noticeNotSent", {
                          status: passwordReceipt.notice.status,
                        })}
                  </li>
                  {passwordReceipt.requireChange && (
                    <li>{t("platformPage.accounts.password.expiresIn72h")}</li>
                  )}
                </ul>
                {passwordReceipt.notice.status !== "SENT" && (
                  <Button
                    icon={<KeyRound size={15} />}
                    disabled={resetPending}
                    onClick={() => {
                      const target = passwordTarget;
                      closeActions();
                      setResetTarget(target);
                    }}
                  >
                    {t("platformPage.accounts.password.offerResetLink")}
                  </Button>
                )}
              </>
            ) : (
              <>
                {passwordError && (
                  <div className="pc-error" role="alert">
                    <span>{passwordError}</span>
                    {passwordRequirements.length > 0 && (
                      <ul className="pc-password-requirements">
                        {passwordRequirements.map((requirement) => (
                          <li key={requirement}>{requirement}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
                <Field
                  label={t("platformPage.accounts.password.valueLabel")}
                  htmlFor="pc-password-value"
                  hint={t(
                    `platformPage.accounts.password.strength.${passwordEvaluation.level}`,
                  )}
                  required
                >
                  <Input
                    id="pc-password-value"
                    type="password"
                    autoComplete="new-password"
                    value={passwordDraft.value}
                    onChange={(event) =>
                      setPasswordDraft({
                        ...passwordDraft,
                        value: event.target.value,
                      })
                    }
                  />
                </Field>

                <progress
                  className="pc-password-meter"
                  max={passwordEvaluation.totalSteps}
                  value={passwordEvaluation.filledSteps}
                  aria-label={t("platformPage.accounts.password.meterAria")}
                />
                <Field
                  label={t("platformPage.accounts.password.reasonLabel")}
                  htmlFor="pc-password-reason"
                  hint={t("platformPage.accounts.password.reasonHint")}
                  required
                >
                  <Textarea
                    id="pc-password-reason"
                    rows={3}
                    value={passwordDraft.reason}
                    onChange={(event) =>
                      setPasswordDraft({
                        ...passwordDraft,
                        reason: event.target.value,
                      })
                    }
                  />
                </Field>

                <Field
                  label={t("platformPage.accounts.password.confirmationLabel")}
                  htmlFor="pc-password-confirmation"
                  hint={t("platformPage.accounts.password.confirmationHint", {
                    email: passwordTarget.email,
                  })}
                  required
                >
                  <Input
                    id="pc-password-confirmation"
                    autoComplete="off"
                    value={passwordDraft.confirmation}
                    onChange={(event) =>
                      setPasswordDraft({
                        ...passwordDraft,
                        confirmation: event.target.value,
                      })
                    }
                  />
                </Field>
                <Toggle
                  checked={passwordDraft.mustChangeOnFirstLogin}
                  onChange={(checked) =>
                    setPasswordDraft({
                      ...passwordDraft,
                      mustChangeOnFirstLogin: checked,
                    })
                  }
                  label={t("platformPage.accounts.password.mustChangeLabel")}
                  description={t(
                    "platformPage.accounts.password.mustChangeDescription",
                  )}
                />
              </>
            )}
          </Modal>
        )}
      </DialogPresence>

      <DialogPresence>
        {resetTarget && (
          <ConfirmDialog
            tone="danger"
            icon={<KeyRound size={20} />}
            title={t("platformPage.accounts.drawer.resetConfirmTitle")}
            description={t("platformPage.accounts.drawer.resetConfirmBody", {
              name: resetTarget.name,
              email: resetTarget.email,
            })}
            consequences={[
              t("platformPage.accounts.drawer.resetRevokesPrevious"),
              t("platformPage.accounts.drawer.resetSingleUse"),
              t("platformPage.accounts.drawer.resetOnlyCopy"),
            ]}
            confirmLabel={t("platformPage.accounts.drawer.resetConfirmAction")}
            busy={resetPending}
            onClose={closeActions}
            onConfirm={() => {
              const target = resetTarget;
              setResetTarget(null);
              if (target) void issuePasswordResetLink(target.id);
            }}
          />
        )}
      </DialogPresence>
    </section>
  );
}
