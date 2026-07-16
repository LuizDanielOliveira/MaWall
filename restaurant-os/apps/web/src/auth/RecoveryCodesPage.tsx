import {
  Check,
  Clipboard,
  KeyRound,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useAuth } from "./auth-context";

export function RecoveryCodesPage() {
  const { recoveryCodes, acknowledgeRecoveryCodes } = useAuth();
  const [acknowledged, setAcknowledged] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "error">(
    "idle",
  );

  useEffect(() => {
    if (copyState !== "copied") return;
    const timer = window.setTimeout(() => setCopyState("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  if (!recoveryCodes) return null;

  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(recoveryCodes!.codes.join("\n"));
      setCopyState("copied");
    } catch {
      setCopyState("error");
    }
  }

  return (
    <main className="mfa-recovery-shell" data-ui-version="2">
      <section className="mfa-recovery-card" aria-labelledby="recovery-title">
        <div className="mfa-recovery-icon" aria-hidden="true">
          <ShieldCheck size={28} />
        </div>
        <header>
          <span>Proteção da conta</span>
          <h1 id="recovery-title">Guarde seus códigos de recuperação</h1>
          <p>
            Eles são a sua única alternativa se você perder o acesso ao
            autenticador. Cada código funciona uma vez.
          </p>
        </header>

        <div className="mfa-recovery-warning">
          <TriangleAlert size={18} aria-hidden="true" />
          <span>
            Esta lista não poderá ser exibida novamente. Salve-a agora em um
            gerenciador de senhas ou local seguro.
          </span>
        </div>

        <ol className="mfa-recovery-grid" aria-label="Códigos de recuperação">
          {recoveryCodes.codes.map((code) => (
            <li key={code}>
              <KeyRound size={14} aria-hidden="true" />
              <code>{code}</code>
            </li>
          ))}
        </ol>

        <button
          type="button"
          className="mfa-copy-button"
          onClick={() => void copyCodes()}
        >
          {copyState === "copied" ? (
            <Check size={17} aria-hidden="true" />
          ) : (
            <Clipboard size={17} aria-hidden="true" />
          )}
          {copyState === "copied" ? "Códigos copiados" : "Copiar todos"}
        </button>
        {copyState === "error" && (
          <p className="mfa-inline-error" role="alert">
            O navegador bloqueou a cópia. Selecione e copie os códigos
            manualmente.
          </p>
        )}

        <label className="mfa-recovery-ack">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>Confirmei que os códigos estão guardados em local seguro.</span>
        </label>

        <button
          type="button"
          className="mfa-recovery-finish"
          disabled={!acknowledged}
          onClick={acknowledgeRecoveryCodes}
        >
          {recoveryCodes.reauthenticationRequired
            ? "Concluir e entrar novamente"
            : "Concluir"}
        </button>
      </section>
    </main>
  );
}
