import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clipboard,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/auth-context";
import { api, type MfaEnrollment } from "../../lib/api";
import { safeAuthErrorMessage } from "../../lib/auth-error-message.js";
// `.mfa-settings-*` saiu do entry em 03/09/2026 e agora viaja com o chunk do
// centro de ajustes, que e a unica tela que monta este painel.
import "../../mfa.css";
import { Button, ConfirmDialog, Input } from "../../ui/components";
import { formatDateTime } from "../../ui/formatters";

function formatDate(value: string | null) {
  if (!value) return null;
  return formatDateTime(value);
}

function secretFromUri(uri: string) {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

export function MfaSecurityPanel({ token }: { token: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { presentRecoveryCodes, requireReauthentication } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [enrollment, setEnrollment] = useState<MfaEnrollment | null>(null);
  const [confirmationCode, setConfirmationCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<
    "start" | "confirm" | "regenerate" | "disable" | null
  >(null);
  const [copyState, setCopyState] = useState<"secret" | "uri" | null>(null);
  const [showDisable, setShowDisable] = useState(false);

  const statusQuery = useQuery({
    queryKey: ["auth", "mfa"],
    queryFn: () => api.mfaStatus(token),
    staleTime: 30_000,
  });

  const manualSecret = useMemo(
    () => (enrollment ? secretFromUri(enrollment.otpauthUri) : ""),
    [enrollment],
  );

  useEffect(() => {
    if (!copyState) return;
    const timer = window.setTimeout(() => setCopyState(null), 2200);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  async function copy(value: string, kind: "secret" | "uri") {
    try {
      await navigator.clipboard.writeText(value);
      setCopyState(kind);
      setError(null);
    } catch {
      setError(t("settings.mfa.copyBlocked"));
    }
  }

  async function startEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (currentPassword.length < 6 || busy) return;

    const password = currentPassword;
    setCurrentPassword("");
    setBusy("start");
    setError(null);
    try {
      const result = await api.startMfaEnrollment(token, password);
      setEnrollment(result);
      setConfirmationCode("");
      await queryClient.invalidateQueries({ queryKey: ["auth", "mfa"] });
    } catch (startError) {
      setEnrollment(null);
      setError(
        safeAuthErrorMessage(startError, {
          surface: "mfa-settings",
          fallback: t("settings.mfa.startError"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
    } finally {
      setBusy(null);
    }
  }

  async function confirmEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = confirmationCode.replace(/\D/g, "");
    if (!/^\d{6}$/.test(code) || busy) {
      setError(t("settings.mfa.invalidCode"));
      return;
    }

    setConfirmationCode("");
    setBusy("confirm");
    setError(null);
    try {
      const result = await api.confirmMfaEnrollment(token, code);
      setEnrollment(null);
      presentRecoveryCodes(
        result.recoveryCodes,
        result.reauthenticationRequired,
      );
    } catch (confirmError) {
      setError(
        safeAuthErrorMessage(confirmError, {
          surface: "mfa-settings",
          fallback: t("settings.mfa.confirmError"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
    } finally {
      setBusy(null);
    }
  }

  async function regenerateRecoveryCodes() {
    if (busy) return;
    setBusy("regenerate");
    setError(null);
    try {
      const result = await api.regenerateMfaRecoveryCodes(token);
      presentRecoveryCodes(result.recoveryCodes, false);
      await queryClient.invalidateQueries({ queryKey: ["auth", "mfa"] });
    } catch (regenerateError) {
      setError(
        safeAuthErrorMessage(regenerateError, {
          surface: "mfa-settings",
          fallback: t("settings.mfa.regenerateError"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
    } finally {
      setBusy(null);
    }
  }

  async function disableMfa() {
    if (busy) return;
    setBusy("disable");
    setError(null);
    try {
      const result = await api.disableMfa(token);
      setShowDisable(false);
      if (result.reauthenticationRequired) {
        requireReauthentication(t("settings.mfa.reauthMessage"));
      }
    } catch (disableError) {
      setError(
        safeAuthErrorMessage(disableError, {
          surface: "mfa-settings",
          fallback: t("settings.mfa.disableError"),
          translate: (key, values) => t(`auth.safeErrors.${key}`, values),
        }),
      );
      setShowDisable(false);
    } finally {
      setBusy(null);
    }
  }

  if (statusQuery.isLoading) {
    return (
      <section className="set-panel mfa-settings-card" aria-busy="true">
        <div className="mfa-step-state" role="status">
          <span className="login-spinner" aria-hidden="true" />
          {t("settings.mfa.checking")}
        </div>
      </section>
    );
  }

  if (!statusQuery.data) {
    return (
      <section className="set-panel mfa-settings-card">
        <div className="mfa-inline-error" role="alert">
          {t("settings.mfa.statusLoadError")}
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void statusQuery.refetch()}
          >
            {t("settings.mfa.retry")}
          </Button>
        </div>
      </section>
    );
  }

  const status = statusQuery.data;
  const enrollmentExpiresAt = formatDate(status.enrollmentExpiresAt);

  return (
    <section
      className="set-panel mfa-settings-card"
      aria-labelledby="mfa-title"
    >
      <div className="mfa-settings-head">
        <div>
          <span className="mfa-settings-icon" aria-hidden="true">
            {status.enabled ? (
              <ShieldCheck size={20} />
            ) : (
              <KeyRound size={20} />
            )}
          </span>
          <div>
            <h2 id="mfa-title">{t("settings.mfa.title")}</h2>
            <p>{t("settings.mfa.subtitle")}</p>
          </div>
        </div>
        <span className={status.enabled ? "mfa-status is-on" : "mfa-status"}>
          {status.enabled
            ? t("settings.mfa.statusOn")
            : t("settings.mfa.statusOff")}
        </span>
      </div>

      {status.enabled ? (
        <div className="mfa-enabled-body">
          <div className="mfa-security-stats">
            <div>
              <span>{t("settings.mfa.enabledAt")}</span>
              <strong>{formatDate(status.enabledAt) ?? "—"}</strong>
            </div>
            <div>
              <span>{t("settings.mfa.codesRemaining")}</span>
              <strong>{status.recoveryCodesRemaining}</strong>
            </div>
          </div>

          {status.recoveryCodesRemaining <= 2 && (
            <div className="mfa-settings-warning">
              <TriangleAlert size={17} aria-hidden="true" />
              {t("settings.mfa.lowCodesWarning")}
            </div>
          )}

          <div className="mfa-settings-actions">
            <Button
              variant="secondary"
              iconLeft={<RefreshCw size={16} />}
              disabled={Boolean(busy)}
              onClick={() => void regenerateRecoveryCodes()}
            >
              {busy === "regenerate"
                ? t("settings.mfa.regenerating")
                : t("settings.mfa.regenerate")}
            </Button>
            <Button
              variant="danger-outline"
              iconLeft={<ShieldOff size={16} />}
              disabled={Boolean(busy)}
              onClick={() => setShowDisable(true)}
            >
              {t("settings.mfa.disable")}
            </Button>
          </div>
        </div>
      ) : enrollment ? (
        <div className="mfa-enrollment-flow">
          <div className="mfa-enrollment-step">
            <span>1</span>
            <div>
              <strong>{t("settings.mfa.step1Title")}</strong>
              <p>
                {t("settings.mfa.step1Body", {
                  expiresAt: formatDate(enrollment.expiresAt),
                })}
              </p>
            </div>
          </div>

          <div className="mfa-secret-box">
            <span>{t("settings.mfa.manualKey")}</span>
            <code>{manualSecret}</code>
            <Button
              size="sm"
              variant="secondary"
              iconLeft={
                copyState === "secret" ? (
                  <Check size={15} />
                ) : (
                  <Clipboard size={15} />
                )
              }
              onClick={() => void copy(manualSecret, "secret")}
            >
              {copyState === "secret"
                ? t("settings.mfa.keyCopied")
                : t("settings.mfa.copyKey")}
            </Button>
          </div>

          <details className="mfa-uri-details">
            <summary>{t("settings.mfa.advancedUri")}</summary>
            <code>{enrollment.otpauthUri}</code>
            <Button
              size="sm"
              variant="ghost"
              iconLeft={
                copyState === "uri" ? (
                  <Check size={15} />
                ) : (
                  <Clipboard size={15} />
                )
              }
              onClick={() => void copy(enrollment.otpauthUri, "uri")}
            >
              {copyState === "uri"
                ? t("settings.mfa.uriCopied")
                : t("settings.mfa.copyUri")}
            </Button>
          </details>

          <form className="mfa-confirm-form" onSubmit={confirmEnrollment}>
            <div className="mfa-enrollment-step">
              <span>2</span>
              <div>
                <strong>{t("settings.mfa.step2Title")}</strong>
                <p>{t("settings.mfa.step2Body")}</p>
              </div>
            </div>
            <Input
              id="mfa-confirm-code"
              label={t("settings.mfa.codeLabel")}
              value={confirmationCode}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              minLength={6}
              maxLength={6}
              autoFocus
              onChange={(event) =>
                setConfirmationCode(
                  event.target.value.replace(/\D/g, "").slice(0, 6),
                )
              }
            />
            <div className="mfa-settings-actions">
              <Button
                variant="ghost"
                disabled={Boolean(busy)}
                onClick={() => {
                  setEnrollment(null);
                  setConfirmationCode("");
                  setError(null);
                }}
              >
                {t("settings.mfa.cancel")}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={busy === "confirm" || confirmationCode.length !== 6}
              >
                {busy === "confirm"
                  ? t("settings.mfa.activating")
                  : t("settings.mfa.activate")}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <form className="mfa-start-form" onSubmit={startEnrollment}>
          <p>{t("settings.mfa.startIntro")}</p>
          {enrollmentExpiresAt && (
            <div className="mfa-settings-warning">
              <TriangleAlert size={17} aria-hidden="true" />
              {t("settings.mfa.previousEnrollmentExpires", {
                expiresAt: enrollmentExpiresAt,
              })}
            </div>
          )}
          <Input
            id="mfa-current-password"
            label={t("settings.mfa.currentPassword")}
            value={currentPassword}
            type="password"
            autoComplete="current-password"
            minLength={6}
            maxLength={128}
            required
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
          <div className="mfa-settings-actions">
            <Button
              type="submit"
              variant="primary"
              disabled={busy === "start" || currentPassword.length < 6}
            >
              {busy === "start"
                ? t("settings.mfa.preparing")
                : t("settings.mfa.start")}
            </Button>
          </div>
        </form>
      )}

      {error && (
        <div className="mfa-inline-error" role="alert">
          {error}
        </div>
      )}

      {showDisable && (
        <ConfirmDialog
          title={t("settings.mfa.disableConfirmTitle")}
          description={t("settings.mfa.disableConfirmDescription")}
          icon={<ShieldOff size={20} />}
          confirmLabel={t("settings.mfa.disable")}
          tone="danger"
          busy={busy === "disable"}
          onClose={() => setShowDisable(false)}
          onConfirm={() => void disableMfa()}
        />
      )}
    </section>
  );
}
