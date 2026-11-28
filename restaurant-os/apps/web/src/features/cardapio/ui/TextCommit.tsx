import { useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/*
 * TEXTO QUE GRAVA AO SAIR: nome de categoria, de estacao, de grupo ou de
 * opcao, e o texto publico da categoria. Enter (no campo de uma linha) ou
 * sair do campo grava; Esc desiste. Curto demais nao chama o servidor e diz
 * o porque embaixo do campo; a recusa do servidor tambem aparece ali.
 * Comentario sem acento (catraca de i18n).
 */
export function TextCommit({
  value,
  label,
  placeholder,
  minLength = 2,
  maxLength,
  multiline = false,
  grow = false,
  allowEmpty = false,
  error,
  disabled = false,
  className = "cdp-inp",
  onCommit,
}: {
  value: string;
  label: string;
  placeholder?: string;
  minLength?: number;
  maxLength?: number;
  multiline?: boolean;
  /** Uma linha que cresce com o texto (nome comprido nao fica cortado): Enter grava. */
  grow?: boolean;
  /** Vazio vale (texto opcional): grava `""`. */
  allowEmpty?: boolean;
  error: string | null;
  disabled?: boolean;
  className?: string;
  onCommit: (next: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const skip = useRef(false);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const shownValue = draft ?? value;
  // Navegador sem `field-sizing: content`: a altura acompanha o texto por
  // conta propria (nome comprido nunca fica cortado numa linha so).
  useLayoutEffect(() => {
    const node = area.current;
    if (!grow || !node || typeof CSS === "undefined" || CSS.supports?.("field-sizing", "content")) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
  }, [grow, shownValue]);

  async function commit() {
    if (skip.current) {
      skip.current = false;
      setDraft(null);
      setInvalid(null);
      return;
    }
    if (draft === null) return;
    const next = draft.trim();
    if (next === value.trim()) {
      setDraft(null);
      setInvalid(null);
      return;
    }
    if (!(allowEmpty && next === "") && next.length < minLength) {
      setInvalid(t("cardapio.textShort", { count: minLength }));
      return;
    }
    setInvalid(null);
    // Gravando: o campo trava (nada digitado some em silencio). Recusou
    // (servidor ou item ainda ocupado): volta ao valor do servidor e diz que
    // nao salvou.
    setSaving(true);
    const ok = await onCommit(next).finally(() => setSaving(false));
    setDraft(null);
    if (!ok) setFailed(true);
  }

  const message = invalid ?? error ?? (failed ? t("cardapio.errors.short.other") : null);
  const common = {
    className,
    value: shownValue,
    placeholder,
    maxLength,
    disabled: disabled || saving,
    "aria-busy": saving || undefined,
    "aria-label": label,
    "aria-invalid": message ? true : undefined,
    "aria-describedby": message ? errorId : undefined,
    onFocus: () => {
      setFailed(false);
      setDraft((current) => current ?? value);
    },
    onBlur: () => void commit(),
  } as const;
  return (
    <>
      {multiline || grow ? (
        <textarea
          {...common}
          ref={area}
          rows={grow ? 1 : 3}
          data-grow={grow || undefined}
          onChange={(event) => setDraft(grow ? event.target.value.replace(/\n/g, " ") : event.target.value)}
          onKeyDown={(event) => {
            if (grow && event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              skip.current = true;
              event.currentTarget.blur();
            }
          }}
        />
      ) : (
        <input
          {...common}
          type="text"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") {
              skip.current = true;
              event.currentTarget.blur();
            }
          }}
        />
      )}
      {message && (
        <small id={errorId} className="cdp-err" role="alert">
          {message}
        </small>
      )}
    </>
  );
}
