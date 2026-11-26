import { Check } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatMoney, moneyErrorKey, moneyParts, parseMoneyTyped } from "../model/dinheiro";

/*
 * O PRECO NA LINHA: Enter ou sair do campo grava; Esc desiste. Deu certo, o
 * selo de salvo pisca dentro do proprio campo; deu errado (valor invalido ou
 * recusa do servidor), o erro aparece embaixo do campo e o valor volta.
 *
 * Tres cuidados de quem digita rapido (26/11/2026):
 * - o foco marca o valor inteiro, entao digitar ja troca o preco;
 * - Enter com valor que nao se le NAO sai do campo: o erro aparece e a mao
 *   continua no lugar para corrigir;
 * - na lista (`flow`), Enter e seta para baixo levam ao preco de baixo e
 *   Shift+Enter e seta para cima ao de cima, como numa planilha.
 * Gravando, o campo fica so de leitura (nao `disabled`): o foco nao se perde.
 * Comentario sem acento (catraca de i18n).
 */

type Verdict = { kind: "skip" } | { kind: "bad"; message: string } | { kind: "ok"; cents: number };

/** O proximo campo de preco da mesma tela, na ordem em que aparecem. */
function neighbour(field: HTMLInputElement, step: 1 | -1): HTMLInputElement | null {
  const root = field.closest(".cdp-page") ?? field.ownerDocument;
  const fields = [...root.querySelectorAll<HTMLInputElement>("input.cdp-money")].filter((node) => !node.disabled);
  const index = fields.indexOf(field);
  return index < 0 ? null : (fields[index + step] ?? null);
}

export function MoneyField({
  value,
  label,
  error,
  disabled = false,
  busy = false,
  refuseZero = false,
  flow = false,
  onCommit,
  onInvalid,
}: {
  value: number;
  label: string;
  error: string | null;
  disabled?: boolean;
  /** O item esta gravando outra coisa: o campo espera sem perder o foco. */
  busy?: boolean;
  /** Preco que ja existe nao vira zero por um toque: quem quer parar de vender usa a chave. */
  refuseZero?: boolean;
  /** Numa lista de precos: Enter e as setas andam para o campo vizinho. */
  flow?: boolean;
  onCommit: (cents: number) => Promise<boolean>;
  /** O texto do campo nao se le (true) ou voltou a se ler (false): o rascunho de quem usa precisa saber. */
  onInvalid?: (invalid: boolean) => void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  // Quanto o valor andou na ultima gravacao: aparece junto do selo de salvo.
  const [delta, setDelta] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const skip = useRef(false);
  // O clique que deu o foco nao desfaz a selecao do valor inteiro.
  const keepSelection = useRef(false);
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

  /** O que o texto do campo quer dizer, sem gravar nada. */
  function judge(text: string | null): Verdict {
    if (text === null) return { kind: "skip" };
    // Preco 0 mostra o campo vazio: so passar por ele nao e "vazio" nem muda nada.
    if (value === 0 && text.trim() === "") return { kind: "skip" };
    const parsed = parseMoneyTyped(text);
    if (!parsed.ok) return { kind: "bad", message: t(moneyErrorKey(parsed.code)) };
    if (refuseZero && parsed.cents === 0 && value > 0) return { kind: "bad", message: t("cardapio.price.zero") };
    return { kind: "ok", cents: parsed.cents };
  }

  function refuse(message: string) {
    setInvalid(message);
    report(true);
  }

  async function commit() {
    keepSelection.current = false;
    if (skip.current) {
      skip.current = false;
      setDraft(null);
      setInvalid(null);
      report(false);
      return;
    }
    const verdict = judge(draft);
    if (verdict.kind === "bad") {
      refuse(verdict.message);
      return;
    }
    setInvalid(null);
    report(false);
    setDraft(null);
    if (verdict.kind === "skip" || verdict.cents === value) return;
    // Gravando: o campo fica so de leitura (a segunda edicao nunca some em
    // silencio). Recusou (servidor ou item ainda ocupado): o campo ja mostra o
    // valor do servidor e diz que nao salvou.
    setSaving(true);
    const from = value;
    const ok = await onCommit(verdict.cents).finally(() => setSaving(false));
    if (ok) {
      setDelta(verdict.cents - from);
      setSaved((count) => count + 1);
    } else setFailed(true);
  }

  /** Enter e setas: valor ruim fica no campo; valor bom anda (ou so sai). */
  function leave(field: HTMLInputElement, step: 1 | -1) {
    const verdict = judge(draft);
    if (verdict.kind === "bad") {
      refuse(verdict.message);
      field.select();
      return;
    }
    const next = flow ? neighbour(field, step) : null;
    if (next) next.focus();
    else field.blur();
  }

  const locked = busy || saving;
  const message = invalid ?? error ?? (failed ? t("cardapio.errors.short.other") : null);
  return (
    <div className="cdp-mwrap">
      <label className={`cdp-mw${saved ? " is-ok" : ""}${message ? " is-bad" : ""}${locked ? " is-busy" : ""}`}>
        <span aria-hidden="true">{parts.symbol}</span>
        <input
          className="cdp-money"
          inputMode="decimal"
          value={draft ?? (value > 0 ? parts.amount : "")}
          placeholder={moneyParts(0).amount}
          aria-label={label}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? errorId : undefined}
          disabled={disabled}
          readOnly={locked}
          aria-busy={locked || undefined}
          onFocus={(event) => {
            setFailed(false);
            if (draft === null) setDraft(value > 0 ? parts.amount : "");
            keepSelection.current = true;
            event.currentTarget.select();
          }}
          onMouseUp={(event) => {
            if (!keepSelection.current) return;
            keepSelection.current = false;
            event.preventDefault();
          }}
          onChange={(event) => {
            if (locked) return;
            setDraft(event.target.value);
          }}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            if (event.key === "Enter") {
              event.preventDefault();
              leave(event.currentTarget, event.shiftKey ? -1 : 1);
            } else if (flow && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              leave(event.currentTarget, event.key === "ArrowDown" ? 1 : -1);
            } else if (event.key === "Escape") {
              skip.current = true;
              event.currentTarget.blur();
            }
          }}
        />
        <i aria-hidden="true">
          <Check />
        </i>
      </label>
      {saved > 0 && delta !== 0 && (
        <em className={`cdp-delta ${delta > 0 ? "is-up" : "is-down"}`} aria-hidden="true">
          {delta > 0 ? `+${formatMoney(delta)}` : formatMoney(delta)}
        </em>
      )}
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
