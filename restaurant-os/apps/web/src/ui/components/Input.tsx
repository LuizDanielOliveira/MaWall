import type {
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import { useId } from "react";

type FieldShellProps = {
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  htmlFor?: string;
  hintId?: string;
  errorId?: string;
  children: ReactNode;
  className?: string;
};

function hasContent(value: ReactNode): boolean {
  return value !== undefined && value !== null && value !== false && value !== "";
}

function describedBy(
  existing: string | undefined,
  messageId: string | undefined,
): string | undefined {
  return [existing, messageId].filter(Boolean).join(" ") || undefined;
}

/** Casca padrão de campo: label + controle + hint/erro. */
export function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  hintId,
  errorId,
  children,
  className,
}: FieldShellProps) {
  const hasError = hasContent(error);
  const hasHint = hasContent(hint);

  return (
    <div className={["ds-field", className].filter(Boolean).join(" ")}>
      {label && (
        <label className="ds-field-label" htmlFor={htmlFor}>
          {label}
          {required && (
            <span className="ds-field-req" aria-hidden="true">
              *
            </span>
          )}
        </label>
      )}
      {children}
      {hasError ? (
        <span id={errorId} className="ds-field-error" role="alert">
          {error}
        </span>
      ) : hasHint ? (
        <span id={hintId} className="ds-field-hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
  icon?: ReactNode;
  /** Prefixo fixo à esquerda do valor (ex.: "R$"). */
  prefix?: ReactNode;
};

export function Input({
  label,
  hint,
  error,
  icon,
  prefix,
  required,
  className,
  id,
  ...rest
}: InputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hasError = hasContent(error);
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const descriptionId = hasError
    ? errorId
    : hasContent(hint)
      ? hintId
      : undefined;
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
      hintId={hintId}
      errorId={errorId}
    >
      <span className={`ds-input ${hasError ? "is-error" : ""}`}>
        {icon && <span className="ds-input-icon">{icon}</span>}
        {prefix && <span className="ds-input-prefix">{prefix}</span>}
        <input
          {...rest}
          id={fieldId}
          className={className}
          required={required}
          aria-invalid={rest["aria-invalid"] ?? (hasError || undefined)}
          aria-describedby={describedBy(
            rest["aria-describedby"],
            descriptionId,
          )}
        />
      </span>
    </Field>
  );
}

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
};

export function Textarea({
  label,
  hint,
  error,
  required,
  id,
  className,
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hasError = hasContent(error);
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const descriptionId = hasError
    ? errorId
    : hasContent(hint)
      ? hintId
      : undefined;
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
      hintId={hintId}
      errorId={errorId}
    >
      <textarea
        {...rest}
        id={fieldId}
        className={["ds-textarea", className].filter(Boolean).join(" ")}
        required={required}
        aria-invalid={rest["aria-invalid"] ?? (hasError || undefined)}
        aria-describedby={describedBy(
          rest["aria-describedby"],
          descriptionId,
        )}
      />
    </Field>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
};

export function Select({
  label,
  hint,
  error,
  required,
  id,
  children,
  className,
  ...rest
}: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const hasError = hasContent(error);
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const descriptionId = hasError
    ? errorId
    : hasContent(hint)
      ? hintId
      : undefined;
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
      hintId={hintId}
      errorId={errorId}
    >
      <select
        {...rest}
        id={fieldId}
        className={["ds-select", className].filter(Boolean).join(" ")}
        required={required}
        aria-invalid={rest["aria-invalid"] ?? (hasError || undefined)}
        aria-describedby={describedBy(
          rest["aria-describedby"],
          descriptionId,
        )}
      >
        {children}
      </select>
    </Field>
  );
}
