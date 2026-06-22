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
  children: ReactNode;
  className?: string;
};

/** Casca padrão de campo: label + controle + hint/erro. */
export function Field({
  label,
  hint,
  error,
  required,
  htmlFor,
  children,
  className,
}: FieldShellProps) {
  return (
    <div className={["ds-field", className].filter(Boolean).join(" ")}>
      {label && (
        <label className="ds-field-label" htmlFor={htmlFor}>
          {label}
          {required && <span className="ds-field-req">*</span>}
        </label>
      )}
      {children}
      {error ? (
        <span className="ds-field-error">{error}</span>
      ) : hint ? (
        <span className="ds-field-hint">{hint}</span>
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
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
    >
      <span className={`ds-input ${error ? "is-error" : ""}`}>
        {icon && <span className="ds-input-icon">{icon}</span>}
        {prefix && <span className="ds-input-prefix">{prefix}</span>}
        <input id={fieldId} className={className} {...rest} />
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
  ...rest
}: TextareaProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
    >
      <textarea id={fieldId} className="ds-textarea" {...rest} />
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
  ...rest
}: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
    >
      <select id={fieldId} className="ds-select" {...rest}>
        {children}
      </select>
    </Field>
  );
}
