import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle, Check, Loader2, Lock, User } from "lucide-react";
import { approvalError, codeOf, type Approver, type LacksKey, type MgrError } from "./approval-codes";

/** A espera da repeticao (retryAfterSeconds do servidor; 1 s, no maximo 3). */
function retryAfterOf(error: unknown): number {
  const raw = (error as { payload?: { retryAfterSeconds?: unknown } })?.payload?.retryAfterSeconds;
  const seconds = typeof raw === "number" && raw > 0 ? raw : 1;
  return Math.min(3, seconds) * 1000;
}
import { RadioGroup } from "./RadioGroup";
import "./manager-approval.css";

/**
 * A CAIXA DO GERENTE (11/11/2026): o gerente escolhe o proprio nome, le em
 * destaque O QUE esta aprovando (a acao e o valor exato do pedido de
 * aprovacao) e digita o codigo de 6 numeros do app dele. A mesma caixa nos
 * Ajustes do novo pedido e na tela da Conta; as chamadas chegam por props
 * (cada tela tem o seu token e o seu jeito de guardar a aprovacao).
 *
 * Sem ninguem com o app (lista vazia, ou todos recusados com
 * `APPROVER_MFA_REQUIRED`): a caixa diz isso no lugar e aponta onde o
 * gerente cadastra o autenticador, em vez de um seletor vazio.
 */
export type ManagerApprovalBoxProps<T> = {
  action: string;
  /** O que vai no corpo do pedido de aprovacao: centavos (desconto, taxa) ou o % (servico). */
  amountCents: number;
  /** A acao e o valor EXATO de `amountCents`, para o gerente ler antes do codigo. */
  what: string;
  /** Por que precisa do gerente (curto). */
  why: string;
  lacksKey?: LacksKey;
  /** Quem esta logado: na lista, o nome dele vem marcado "voce" (conta de um login so). */
  selfId?: string | null;
  /** O prefixo dos ids (`<p>-code`, `<p>-ok`, `<p>-cancel`). */
  idPrefix?: string;
  loadApprovers: (action: string) => Promise<Approver[]>;
  approve: (input: { approverId: string; code: string; action: string; amountCents: number }) => Promise<T>;
  onCancel: () => void;
  onApproved: (approval: T) => void;
};

function focusSoon(selector: string) {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
}

export function ManagerApprovalBox<T>({
  action,
  amountCents,
  what,
  why,
  lacksKey = "errLacks",
  idPrefix = "mab",
  selfId = null,
  loadApprovers,
  approve,
  onCancel,
  onApproved,
}: ManagerApprovalBoxProps<T>) {
  const { t } = useTranslation();
  const [list, setList] = useState<Approver[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [who, setWho] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<MgrError>(null);
  const [busy, setBusy] = useState(false);
  // Quem respondeu "sem o app": sai da escolha (a lista do servidor so traz
  // quem tem, mas o cadastro pode ter caido no meio do caminho).
  const [noMfa, setNoMfa] = useState<readonly string[]>([]);
  const alive = useRef(true);
  const codeId = `${idPrefix}-code`;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const load = () => {
    setFailed(false);
    setList(null);
    loadApprovers(action)
      .then((found) => {
        if (!alive.current) return;
        setList(found);
        setWho((current) => current ?? (found.some((person) => person.id === selfId) ? selfId : found[0]?.id ?? null));
        focusSoon(found.length ? `#${codeId}` : `#${idPrefix}-cancel`);
      })
      .catch(() => {
        if (alive.current) setFailed(true);
      });
  };
  useEffect(load, [action]); // eslint-disable-line react-hooks/exhaustive-deps

  // O logado vem primeiro, como "Voce" (conta de um login so: e ele quem confirma).
  const people =
    list
      ?.filter((person) => !noMfa.includes(person.id))
      .sort((a, b) => Number(b.id === selfId) - Number(a.id === selfId)) ?? null;
  const nobody = people !== null && people.length === 0;
  const chosen = people?.find((person) => person.id === who) ?? people?.[0] ?? null;
  const isSelf = Boolean(chosen && chosen.id === selfId);
  const confirm = () => {
    if (busy || !chosen) return;
    if (!/^\d{6}$/.test(code)) {
      setError({ key: "errDigits" });
      focusSoon(`#${codeId}`);
      return;
    }
    setBusy(true);
    setError(null);
    const input = { approverId: chosen.id, code, action, amountCents };
    // 409 APPROVAL_IN_PROGRESS: o codigo nao foi verificado nem gasto. UMA
    // repeticao depois de `retryAfterSeconds` (1 s), ainda "confirmando";
    // nenhum outro codigo se repete sozinho.
    approve(input)
      .catch((first: unknown) => {
        if (codeOf(first) !== "APPROVAL_IN_PROGRESS") throw first;
        const wait = retryAfterOf(first);
        return new Promise<void>((resolve) => setTimeout(resolve, wait)).then(() => {
          if (!alive.current) throw first;
          return approve(input);
        });
      })
      .then((approval) => {
        if (!alive.current) return;
        setBusy(false);
        onApproved(approval);
      })
      .catch((reason: unknown) => {
        if (!alive.current) return;
        setBusy(false);
        const raw = approvalError(reason, chosen.name, lacksKey);
        // Em andamento: o codigo digitado nao foi gasto e fica no campo.
        if (!raw?.keepCode) setCode("");
        // O proprio logado: o codigo errado e o DELE (conta na trava de login dele).
        const refusal = raw && isSelf && raw.key === "errCode" ? { ...raw, key: "errCodeSelf" } : raw;
        setError(refusal);
        if (refusal?.noMfa) {
          const next = people?.find((person) => person.id !== chosen.id) ?? null;
          setNoMfa((current) => [...current, chosen.id]);
          setWho(next?.id ?? null);
          focusSoon(next ? `#${codeId}` : `#${idPrefix}-cancel`);
          return;
        }
        focusSoon(`#${codeId}`);
      });
  };

  return (
    <div className="mab" data-busy={busy ? "" : undefined} role="group" aria-label={t("managerApproval.region")}>
      <p className="mab-what">
        {what}
      </p>
      <p className="mab-msg">
        <Lock size={16} aria-hidden="true" />
        <span>
          {why} {t(isSelf ? "managerApproval.hintSelf" : "managerApproval.hint")}
        </span>
      </p>
      {failed ? (
        <div className="mab-acts mab-left">
          <p className="mab-msg" data-tone="danger" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{t("managerApproval.errNetwork")}</span>
          </p>
          <button type="button" className="mab-btn" data-v="tonal" onClick={load}>
            {t("managerApproval.retry")}
          </button>
        </div>
      ) : people === null ? (
        <p className="mab-msg" role="status">
          <Loader2 size={16} className="ndl-spin" aria-hidden="true" />
          <span>{t("managerApproval.loading")}</span>
        </p>
      ) : nobody ? (
        <p className="mab-msg mab-none" data-tone="danger" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <b>{t("managerApproval.noneFound")}</b> {t("managerApproval.noneWhere")}
          </span>
        </p>
      ) : (
        <div className="mab-row">
          <RadioGroup className="mab-chips" label={t("managerApproval.who")}>
            {people.map((person) => (
              <button
                key={person.id}
                type="button"
                className="mab-chip"
                role="radio"
                aria-checked={chosen?.id === person.id}
                onClick={() => {
                  setWho(person.id);
                  setError(null);
                  focusSoon(`#${codeId}`);
                }}
              >
                <User size={16} aria-hidden="true" />
                {person.id === selfId ? t("managerApproval.youChip") : person.name}
                {person.role || person.id === selfId ? (
                  <small className="mab-role">
                    {person.id === selfId ? person.name : person.role}
                  </small>
                ) : null}
              </button>
            ))}
          </RadioGroup>
          <input
            id={codeId}
            className="mab-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder={t(isSelf ? "managerApproval.codePlaceholderSelf" : "managerApproval.codePlaceholder")}
            aria-label={isSelf ? t("managerApproval.codeAriaSelf") : t("managerApproval.codeAria", { name: chosen?.name ?? "" })}
            aria-invalid={error && !error.noMfa ? "true" : undefined}
            value={code}
            onChange={(event) => {
              setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                confirm();
              }
            }}
          />
        </div>
      )}
      {error && !nobody ? (
        <p className="mab-msg" data-tone="danger" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{t(`managerApproval.${error.key}`, { name: error.name ?? "", minutes: error.minutes ?? 0 })}</span>
        </p>
      ) : null}
      <div className="mab-acts">
        <button type="button" className="mab-btn" data-v="ghost" id={`${idPrefix}-cancel`} onClick={onCancel}>
          {t(nobody ? "managerApproval.back" : "managerApproval.cancel")}
        </button>
        {nobody ? null : (
          <button
            type="button"
            className="mab-btn"
            data-v="primary"
            id={`${idPrefix}-ok`}
            aria-disabled={busy || !chosen ? "true" : undefined}
            onClick={confirm}
          >
            {busy ? <Loader2 size={18} className="ndl-spin" aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}
            {t("managerApproval.confirm")}
          </button>
        )}
      </div>
    </div>
  );
}
