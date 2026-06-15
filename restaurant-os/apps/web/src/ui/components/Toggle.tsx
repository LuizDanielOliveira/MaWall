import { useId, type ReactNode } from "react";

/** Toggle (switch) acessível com label e descrição opcional. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: ReactNode;
  description?: ReactNode;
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
