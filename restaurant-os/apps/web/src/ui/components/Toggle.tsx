import { useId, type ReactNode } from "react";

/** Toggle (switch) acessivel com label e descricao opcional. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  ariaLabel,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <label className={`ds-toggle ${disabled ? "is-disabled" : ""}`} htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="ds-toggle-track">
        <span className="ds-toggle-thumb" />
      </span>
      {(label || description) && (
        <span className="ds-toggle-text">
          {label && <strong>{label}</strong>}
          {description && <small>{description}</small>}
        </span>
      )}
    </label>
  );
}
