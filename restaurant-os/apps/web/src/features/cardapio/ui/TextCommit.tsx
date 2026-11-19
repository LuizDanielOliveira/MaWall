import { useId, useRef, useState } from "react";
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
  const skip = useRef(false);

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
    const ok = await onCommit(next);
    if (ok) setDraft(null);
  }

  const message = invalid ?? error;
  const common = {
    className,
    value: draft ?? value,
    placeholder,
    maxLength,
    disabled,
    "aria-label": label,
    "aria-invalid": message ? true : undefined,
    "aria-describedby": message ? errorId : undefined,
    onFocus: () => setDraft((current) => current ?? value),
    onBlur: () => void commit(),
  } as const;
  return (
    <>
      {multiline ? (
        <textarea
          {...common}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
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
