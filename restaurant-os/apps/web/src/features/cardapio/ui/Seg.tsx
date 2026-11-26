import type { ReactNode } from "react";

/*
 * BOTOES SEGMENTADOS (um ligado por vez, `aria-pressed`), com contagem
 * opcional ao lado do nome.
 * Comentario sem acento (catraca de i18n).
 */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
  className = "",
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string; icon?: ReactNode; count?: number }[];
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div className={`cdp-seg ${className}`.trim()} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.label}
          {option.count !== undefined && <b>{option.count}</b>}
        </button>
      ))}
    </div>
  );
}
