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
import { useAuth } from "../../auth/auth-context";
import { ApiError, api, type MfaEnrollment } from "../../lib/api";
import { Button, ConfirmDialog, Input } from "../../ui/components";

function messageFrom(error: unknown, fallback: string) {
  if (error instanceof ApiError) return error.message;
  return error instanceof Error ? error.message : fallback;
}

function formatDate(value: string | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function secretFromUri(uri: string) {
  try {
    return new URL(uri).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

export function MfaSecurityPanel({ token }: { token: string }) {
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
      setError(
        "O navegador bloqueou a cópia. Selecione o valor e copie manualmente.",
      );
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
      setError(messageFrom(startError, "Não foi possível iniciar a ativação."));
    } finally {
      setBusy(null);
    }
  }

  async function confirmEnrollment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = confirmationCode.replace(/\D/g, "");
    if (!/^\d{6}$/.test(code) || busy) {
      setError("Digite os 6 dígitos gerados pelo autenticador.");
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
        messageFrom(confirmError, "Não foi possível confirmar o código."),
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
        messageFrom(regenerateError, "Não foi possível gerar novos códigos."),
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
        requireReauthentication(
          "MFA desativado. Entre novamente para continuar com segurança.",
        );
      }
    } catch (disableError) {
      setError(messageFrom(disableError, "Não foi possível desativar o MFA."));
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
          Verificando proteção da conta…
        </div>
      </section>
    );
  }

  if (!statusQuery.data) {
    return (
      <section className="set-panel mfa-settings-card">
        <div className="mfa-inline-error" role="alert">
          Não foi possível carregar o estado do MFA.
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void statusQuery.refetch()}
          >
            Tentar novamente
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
            <h2 id="mfa-title">Autenticação em dois fatores</h2>
            <p>
              Proteja o acesso e confirme novamente operações administrativas
              sensíveis.
            </p>
          </div>
        </div>
        <span className={status.enabled ? "mfa-status is-on" : "mfa-status"}>
          {status.enabled ? "Ativo" : "Inativo"}
        </span>
      </div>

      {status.enabled ? (
        <div className="mfa-enabled-body">
          <div className="mfa-security-stats">
            <div>
              <span>Ativado em</span>
              <strong>{formatDate(status.enabledAt) ?? "—"}</strong>
            </div>
            <div>
              <span>Códigos restantes</span>
              <strong>{status.recoveryCodesRemaining}</strong>
            </div>
          </div>

          {status.recoveryCodesRemaining <= 2 && (
            <div className="mfa-settings-warning">
              <TriangleAlert size={17} aria-hidden="true" />
              Restam poucos códigos de recuperação. Gere um novo conjunto e
              substitua o anterior.
            </div>
          )}

          <div className="mfa-settings-actions">
            <Button
              variant="secondary"
              iconLeft={<RefreshCw size={16} />}
              disabled={Boolean(busy)}
              onClick={() => void regenerateRecoveryCodes()}
            >
              {busy === "regenerate" ? "Gerando…" : "Gerar novos códigos"}
            </Button>
            <Button
              variant="danger-outline"
              iconLeft={<ShieldOff size={16} />}
              disabled={Boolean(busy)}
              onClick={() => setShowDisable(true)}
            >
              Desativar MFA
            </Button>
          </div>
        </div>
      ) : enrollment ? (
        <div className="mfa-enrollment-flow">
          <div className="mfa-enrollment-step">
            <span>1</span>
            <div>
              <strong>Adicione a conta ao autenticador</strong>
              <p>
                Use a chave manual ou copie o URI de configuração. Esses dados
                ficam somente nesta tela e expiram em{" "}
                {formatDate(enrollment.expiresAt)}.
              </p>
            </div>
          </div>

          <div className="mfa-secret-box">
            <span>Chave manual</span>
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
              {copyState === "secret" ? "Copiada" : "Copiar chave"}
            </Button>
          </div>

          <details className="mfa-uri-details">
            <summary>Configuração avançada por URI</summary>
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
              {copyState === "uri" ? "URI copiado" : "Copiar URI"}
            </Button>
          </details>

          <form className="mfa-confirm-form" onSubmit={confirmEnrollment}>
            <div className="mfa-enrollment-step">
              <span>2</span>
              <div>
                <strong>Confirme o primeiro código</strong>
                <p>Digite o código atual mostrado pelo seu autenticador.</p>
              </div>
            </div>
            <Input
              id="mfa-confirm-code"
              label="Código de 6 dígitos"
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
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={busy === "confirm" || confirmationCode.length !== 6}
              >
                {busy === "confirm" ? "Ativando…" : "Ativar MFA"}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <form className="mfa-start-form" onSubmit={startEnrollment}>
          <p>
            Você precisará de um aplicativo autenticador compatível com TOTP.
            Confirme sua senha para gerar uma chave temporária de ativação.
          </p>
          {enrollmentExpiresAt && (
            <div className="mfa-settings-warning">
              <TriangleAlert size={17} aria-hidden="true" />
              Uma ativação anterior expira em {enrollmentExpiresAt}. Confirme
              sua senha para gerar uma nova chave.
            </div>
          )}
          <Input
            id="mfa-current-password"
            label="Senha atual"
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
              {busy === "start" ? "Preparando…" : "Iniciar ativação"}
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
          title="Desativar autenticação em dois fatores?"
          description="Sua conta perderá a proteção adicional e todos os códigos de recuperação serão invalidados. Uma confirmação MFA será solicitada antes da alteração."
          icon={<ShieldOff size={20} />}
          confirmLabel="Desativar MFA"
          tone="danger"
          busy={busy === "disable"}
          onClose={() => setShowDisable(false)}
          onConfirm={() => void disableMfa()}
        />
      )}
    </section>
  );
}
