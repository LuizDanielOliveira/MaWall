import { Check } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { moneyInputErrorKey } from "../../../ui/formatters";
import { moneyParts, parseMoney } from "../model/dinheiro";

/*
 * O PRECO NA LINHA: Enter ou sair do campo grava; Esc desiste. Deu certo, o
 * selo de salvo pisca dentro do proprio campo; deu errado (valor invalido ou
 * recusa do servidor), o erro aparece embaixo do campo e o valor volta.
 * Comentario sem acento (catraca de i18n).
 */
export function MoneyField({
  value,
  label,
  error,
  disabled = false,
  onCommit,
  onInvalid,
}: {
  value: number;
  label: string;
  error: string | null;
  disabled?: boolean;
  onCommit: (cents: number) => Promise<boolean>;
  /** O texto do campo nao se le (true) ou voltou a se ler (false): o rascunho de quem usa precisa saber. */
  onInvalid?: (invalid: boolean) => void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const skip = useRef(false);
  const parts = moneyParts(value);
  const reportRef = useRef(onInvalid);
  reportRef.current = onInvalid;
  const report = (bad: boolean) => reportRef.current?.(bad);
  // Saiu da tela com texto invalido: o aviso nao fica preso em quem usa.
  useEffect(() => () => reportRef.current?.(false), []);

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(0), 1450);
    return () => window.clearTimeout(timer);
  }, [saved]);

  async function commit() {
    if (skip.current) {
      skip.current = false;
      setDraft(null);
      setInvalid(null);
      report(false);
      return;
    }
    if (draft === null) return;
    // Preco 0 mostra o campo vazio: so passar por ele nao e "vazio" nem muda nada.
    if (value === 0 && draft.trim() === "") {
      setDraft(null);
      setInvalid(null);
      report(false);
      return;
    }
    const parsed = parseMoney(draft);
    if (!parsed.ok) {
      setInvalid(t(moneyInputErrorKey(parsed.code)));
      report(true);
      return;
    }
    setInvalid(null);
    report(false);
    setDraft(null);
    if (parsed.cents === value) return;
    // Gravando: o campo trava (a segunda edicao nunca some em silencio). Recusou
    // (servidor ou item ainda ocupado): o campo ja mostra o valor do servidor e
    // diz que nao salvou.
    setSaving(true);
    const ok = await onCommit(parsed.cents).finally(() => setSaving(false));
    if (ok) setSaved((count) => count + 1);
    else setFailed(true);
  }

  const message = invalid ?? error ?? (failed ? t("cardapio.errors.short.other") : null);
  return (
    <div className="cdp-mwrap">
      <label className={`cdp-mw${saved ? " is-ok" : ""}${message ? " is-bad" : ""}`}>
        <span aria-hidden="true">{parts.symbol}</span>
        <input
          className="cdp-money"
          inputMode="decimal"
          value={draft ?? (value > 0 ? parts.amount : "")}
          placeholder={moneyParts(0).amount}
          aria-label={label}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? errorId : undefined}
          disabled={disabled || saving}
          aria-busy={saving || undefined}
          onFocus={() => {
            setFailed(false);
            setDraft(value > 0 ? parts.amount : "");
          }}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              skip.current = true;
              event.currentTarget.blur();
            }
          }}
        />
        <i aria-hidden="true">
          <Check />
        </i>
      </label>
      {saved > 0 && (
        <span className="sr-only" role="status">
          {t("cardapio.saved")}
        </span>
      )}
      {message && (
        <small id={errorId} className="cdp-err" role="alert">
          {message}
        </small>
      )}
    </div>
  );
}
