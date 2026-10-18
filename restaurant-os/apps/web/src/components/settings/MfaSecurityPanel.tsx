import { DialogPresence } from "../../ui/dialog-presence";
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
import { useAuth } from "../../auth/use-auth";
import { api, ApiError, type MfaEnrollment } from "../../lib/api";
import { safeAuthErrorMessage } from "../../lib/auth-error-message.js";
import { serverErrorCode } from "../../lib/operator-error";
// `.mfa-settings-*` saiu do entry em 03/09/2026 e agora viaja com o chunk do
// centro de ajustes, que e a unica tela que monta este painel.
import "../../mfa.css";
import "./personal-workspaces.css";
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

/**
 * O QR CODE E A MESMA CHAVE, DESENHADA.
 *
 * O provisionamento por URI `otpauth://` existe desde o comeco; o que faltava
 * era o desenho que todo autenticador sabe ler. Digitar 32 caracteres base32
 * num celular e o caminho em que mais gente erra — e erra em silencio, porque
 * o codigo "confirmado" pelo aparelho errado nunca bate.
 *
 * A biblioteca so entra quando o passo 1 esta na tela (import dinamico), e o
 * desenho e um `<path>` num SVG inline: nada sai para a rede, nem imagem, nem
 * a chave. `null` enquanto carrega ou se o encoder falhar — a chave manual
 * continua abaixo, entao o passo nunca fica sem saida.
 */
function useQrPath(uri: string | null) {
  const [qr, setQr] = useState<{ size: number; d: string } | null>(null);
  useEffect(() => {
    if (!uri) {
      setQr(null);
      return;
    }
    let cancelled = false;
    void import("qrcode-generator")
      .then(({ default: qrcode }) => {
        const code = qrcode(0, "M");
        code.addData(uri, "Byte");
        code.make();
        const modules = code.getModuleCount();
        const quiet = 4;
        const parts: string[] = [];
        for (let row = 0; row < modules; row += 1) {
          for (let col = 0; col < modules; col += 1) {
            if (code.isDark(row, col)) {
              parts.push(`M${col + quiet} ${row + quiet}h1v1h-1z`);
            }
          }
        }
        if (!cancelled) {
          setQr({ size: modules + quiet * 2, d: parts.join("") });
        }
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [uri]);
  return qr;
}

export function MfaSecurityPanel({ token }: { token: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { user, presentRecoveryCodes, requireReauthentication } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [enrollment, setEnrollment] = useState<MfaEnrollment | null>(null);
  const [confirmationCode, setConfirmationCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Erros DO CAMPO ficam no campo (aria-invalid + aria-describedby via
  // `Input.error`); o alerta solto fica para o que nao e de um campo.
  const [codeError, setCodeError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [busy, setBusy] = useState<
    "start" | "confirm" | "regenerate" | "disable" | null
  >(null);
  const [copyState, setCopyState] = useState<"secret" | "uri" | null>(null);
  const [showDisable, setShowDisable] = useState(false);
  const [showRegenerate, setShowRegenerate] = useState(false);

  /*
   * SESSAO DE SUPORTE NAO MEXE NA SEGURANCA DA CONTA DO CLIENTE.
   *
   * O servidor ja recusa (`requireDirectAccountSession`, 403 com codigo
   * `IMPERSONATION_ACCOUNT_SECURITY_FORBIDDEN`). O painel, porem, montava,
   * falhava e oferecia "Tentar novamente" — um botao que nunca teria efeito.
   * Aqui a consulta nem sai, e a tela diz o motivo.
   */
  const supportSession = Boolean(user?.supportSession);

  const statusQuery = useQuery({
    queryKey: ["auth", "mfa"],
    queryFn: () => api.mfaStatus(token),
    staleTime: 30_000,
    enabled: !supportSession,
  });

  const manualSecret = useMemo(
    () => (enrollment ? secretFromUri(enrollment.otpauthUri) : ""),
    [enrollment],
  );
  const qr = useQrPath(enrollment?.otpauthUri ?? null);

  useEffect(() => {
    if (!copyState) return;
    const timer = window.setTimeout(() => setCopyState(null), 2200);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  function translateAuthError(cause: unknown, fallback: string) {
    return safeAuthErrorMessage(cause, {
      surface: "mfa-settings",
      fallback,
      translate: (key, values) => t(`auth.safeErrors.${key}`, values),
    });
  }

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
    setPasswordError(null);
    try {
      const result = await api.startMfaEnrollment(token, password);
      setEnrollment(result);
      setConfirmationCode("");
      setCodeError(null);
      await queryClient.invalidateQueries({ queryKey: ["auth", "mfa"] });
    } catch (startError) {
      setEnrollment(null);
      const message = translateAuthError(
        startError,
        t("settings.mfa.startError"),
      );
      // 401 aqui e "senha atual invalida": e o campo que errou, nao a tela.
      if (startError instanceof ApiError && startError.status === 401) {
        setPasswordError(message);
      } else {
        setError(message);
      }
    } finally {
      setBusy(null);
    }
  }

  async function confirmEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = confirmationCode.replace(/\D/g, "");
    if (!/^\d{6}$/.test(code) || busy) {
      setCodeError(t("settings.mfa.invalidCode"));
      return;
    }

    setConfirmationCode("");
    setBusy("confirm");
    setError(null);
    setCodeError(null);
    try {
      const result = await api.confirmMfaEnrollment(token, code);
      setEnrollment(null);
      presentRecoveryCodes(
        result.recoveryCodes,
        result.reauthenticationRequired,
      );
    } catch (confirmError) {
      const serverCode = serverErrorCode(confirmError);
      const message = translateAuthError(
        confirmError,
        t("settings.mfa.confirmError"),
      );
      if (serverCode === "MFA_ENROLLMENT_EXPIRED") {
        /*
         * A chave morreu no servidor (10 min). Manter o passo 2 aberto com
         * ela na tela convidaria a digitar codigo atras de codigo contra um
         * segredo que nao existe mais: volta ao comeco e diz por que.
         */
        setEnrollment(null);
        setError(message);
        await queryClient.invalidateQueries({ queryKey: ["auth", "mfa"] });
      } else if (serverCode === "MFA_FACTOR_INVALID") {
        setCodeError(message);
      } else {
        setError(message);
      }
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
      setShowRegenerate(false);
      presentRecoveryCodes(result.recoveryCodes, false);
      await queryClient.invalidateQueries({ queryKey: ["auth", "mfa"] });
    } catch (regenerateError) {
      setShowRegenerate(false);
      setError(
        translateAuthError(regenerateError, t("settings.mfa.regenerateError")),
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
        translateAuthError(disableError, t("settings.mfa.disableError")),
      );
      setShowDisable(false);
    } finally {
      setBusy(null);
    }
  }

  if (supportSession) {
    return (
      <section
        className="set-panel mfa-settings-card"
        aria-labelledby="mfa-title"
      >
        <div className="mfa-settings-head">
          <div>
            <span className="mfa-settings-icon" aria-hidden="true">
              <ShieldCheck size={20} />
            </span>
            <div>
              <h2 id="mfa-title">{t("settings.mfa.title")}</h2>
              <p>{t("settings.mfa.subtitle")}</p>
            </div>
          </div>
        </div>
        <div className="mfa-settings-warning" role="status">
          <TriangleAlert size={17} aria-hidden="true" />
          {t("settings.mfa.supportSessionNotice")}
        </div>
      </section>
    );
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
    // 403 e veredito, nao transiente: repetir a consulta devolve o mesmo 403.
    const forbidden =
      statusQuery.error instanceof ApiError && statusQuery.error.status === 403;
    return (
      <section className="set-panel mfa-settings-card">
        <div className="mfa-inline-error" role="alert">
          {translateAuthError(
            statusQuery.error,
            t("settings.mfa.statusLoadError"),
          )}
          {!forbidden && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void statusQuery.refetch()}
            >
              {t("settings.mfa.retry")}
            </Button>
          )}
        </div>
      </section>
    );
  }

  const status = statusQuery.data;
  const enrollmentExpiresAt = formatDate(status.enrollmentExpiresAt);
  /*
   * PASSO 2 SOBREVIVE AO F5.
   *
   * O segredo so e devolvido uma vez (no inicio), mas a inscricao vive no
   * servidor ate `enrollmentExpiresAt`, e confirmar so precisa do codigo. Quem
   * ja adicionou a conta ao autenticador e recarregou a pagina nao deve ter
   * de gerar outra chave — e, se gerar, o autenticador fica com a antiga.
   */
  const resumable = !enrollment && Boolean(enrollmentExpiresAt);

  const confirmForm = (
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
        error={codeError}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        placeholder="000000"
        minLength={6}
        maxLength={6}
        autoFocus={!resumable}
        onChange={(event) => {
          setCodeError(null);
          setConfirmationCode(
            event.target.value.replace(/\D/g, "").slice(0, 6),
          );
        }}
      />
      <div className="mfa-settings-actions">
        {enrollment && (
          <Button
            variant="ghost"
            disabled={Boolean(busy)}
            onClick={() => {
              setEnrollment(null);
              setConfirmationCode("");
              setCodeError(null);
              setError(null);
            }}
          >
            {t("settings.mfa.cancel")}
          </Button>
        )}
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
  );

  const startForm = (
    <form className="mfa-start-form" onSubmit={startEnrollment}>
      {!resumable && <p>{t("settings.mfa.startIntro")}</p>}
      <Input
        id="mfa-current-password"
        label={t("settings.mfa.currentPassword")}
        value={currentPassword}
        error={passwordError}
        type="password"
        autoComplete="current-password"
        minLength={6}
        maxLength={128}
        required
        onChange={(event) => {
          setPasswordError(null);
          setCurrentPassword(event.target.value);
        }}
      />
      <div className="mfa-settings-actions">
        <Button
          type="submit"
          variant={resumable ? "secondary" : "primary"}
          disabled={busy === "start" || currentPassword.length < 6}
        >
          {busy === "start"
            ? t("settings.mfa.preparing")
            : resumable
              ? t("settings.mfa.resumeNewKey")
              : t("settings.mfa.start")}
        </Button>
      </div>
    </form>
  );

  return (
    <section
      className="set-panel mfa-settings-card pws-mfa"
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

      <div
        className="pws-next"
        data-mfa-next={status.enabled ? "recovery" : "enrollment"}
      >
        <span className="pws-eyebrow">
          {t("settings.personalWorkspace.mfa.next")}
        </span>
        <p>
          {t(
            `settings.personalWorkspace.mfa.${status.enabled ? (status.recoveryCodesRemaining <= 2 ? "replace" : "recover") : enrollment || resumable ? "confirm" : "enable"}`,
          )}
        </p>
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

          <aside
            className="pws-context"
            aria-label={t("settings.personalWorkspace.mfa.access")}
          >
            <strong>{t("settings.personalWorkspace.mfa.access")}</strong>
            <ol className="pws-access">
              <li>{t("settings.personalWorkspace.mfa.password")}</li>
              <li>{t("settings.personalWorkspace.mfa.authenticator")}</li>
            </ol>
            <p>{t("settings.personalWorkspace.mfa.recovery")}</p>
            <p className="pws-eyebrow">
              {t("settings.personalWorkspace.mfa.private")}
            </p>
          </aside>

          {status.recoveryCodesRemaining === 0 ? (
            <div className="mfa-settings-warning is-danger" role="alert">
              <TriangleAlert size={17} aria-hidden="true" />
              {t("settings.mfa.noCodesWarning")}
            </div>
          ) : status.recoveryCodesRemaining <= 2 ? (
            <div className="mfa-settings-warning">
              <TriangleAlert size={17} aria-hidden="true" />
              {t("settings.mfa.lowCodesWarning")}
            </div>
          ) : null}

          <div className="mfa-settings-actions">
            <Button
              variant="secondary"
              iconLeft={<RefreshCw size={16} />}
              disabled={Boolean(busy)}
              onClick={() => setShowRegenerate(true)}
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

          <div className="mfa-qr">
            {qr ? (
              <svg
                className="mfa-qr-code"
                viewBox={`0 0 ${qr.size} ${qr.size}`}
                shapeRendering="crispEdges"
                role="img"
                aria-label={t("settings.mfa.qrAlt")}
              >
                {/* preto sobre branco DE PROPOSITO, nos dois temas (mfa.css) */}
                <rect width={qr.size} height={qr.size} />
                <path d={qr.d} />
              </svg>
            ) : (
              <span className="mfa-qr-code is-loading" role="status">
                {t("settings.mfa.qrLoading")}
              </span>
            )}
            <div>
              <strong>{t("settings.mfa.qrLabel")}</strong>
              <p>{t("settings.mfa.qrHint")}</p>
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

          {confirmForm}
        </div>
      ) : resumable ? (
        <div className="mfa-enrollment-flow">
          <div className="mfa-settings-warning">
            <TriangleAlert size={17} aria-hidden="true" />
            <div>
              <strong>{t("settings.mfa.resumeTitle")}</strong>
              <p>
                {t("settings.mfa.resumeBody", {
                  expiresAt: enrollmentExpiresAt,
                })}
              </p>
            </div>
          </div>
          {confirmForm}
          <details className="mfa-uri-details">
            <summary>{t("settings.mfa.resumeNewKeySummary")}</summary>
            <p>{t("settings.mfa.resumeNewKeyBody")}</p>
            {startForm}
          </details>
        </div>
      ) : (
        startForm
      )}

      {error && (
        <div className="mfa-inline-error" role="alert">
          {error}
        </div>
      )}

      <DialogPresence>
        {showRegenerate && (
          <ConfirmDialog
            title={t("settings.mfa.regenerateConfirmTitle")}
            description={t("settings.mfa.regenerateConfirmDescription")}
            consequences={[
              t("settings.mfa.regenerateConsequenceOld", {
                count: status.recoveryCodesRemaining,
              }),
              t("settings.mfa.regenerateConsequenceNew"),
            ]}
            footnote={t("settings.mfa.regenerateFootnote")}
            icon={<RefreshCw size={20} />}
            confirmLabel={t("settings.mfa.regenerateConfirm")}
            busy={busy === "regenerate"}
            onClose={() => setShowRegenerate(false)}
            onConfirm={() => void regenerateRecoveryCodes()}
          />
        )}
      </DialogPresence>

      <DialogPresence>
        {showDisable && (
          <ConfirmDialog
            title={t("settings.mfa.disableConfirmTitle")}
            description={t("settings.mfa.disableConfirmDescription")}
            consequences={[
              t("settings.mfa.disableConsequenceProtection"),
              t("settings.mfa.disableConsequenceCodes"),
              t("settings.mfa.disableConsequenceDevices"),
              t("settings.mfa.disableConsequenceReauth"),
            ]}
            footnote={t("settings.mfa.disableFootnote")}
            icon={<ShieldOff size={20} />}
            confirmLabel={t("settings.mfa.disable")}
            tone="danger"
            busy={busy === "disable"}
            onClose={() => setShowDisable(false)}
            onConfirm={() => void disableMfa()}
          />
        )}
      </DialogPresence>
    </section>
  );
}
