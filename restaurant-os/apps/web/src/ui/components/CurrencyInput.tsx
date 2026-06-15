import { useId, useState, type ReactNode } from "react";
import { formatCurrency, parseMoneyToCents } from "../formatters";
import { Field } from "./Input";

/** Campo monetário: valor em centavos, exibição mascarada (R$). */
export function CurrencyInput({
  valueCents,
  onChangeCents,
  label,
  hint,
  error,
  required,
  placeholder,
  disabled,
}: {
  valueCents: number;
  onChangeCents: (cents: number) => void;
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  const fieldId = useId();
  // Texto editável; só reformata ao perder o foco.
  const [draft, setDraft] = useState<string | null>(null);
  const display = draft ?? formatCurrency(valueCents);

  return (
    <Field
      label={label}
      hint={hint}
      error={error}
      required={required}
      htmlFor={fieldId}
    >
      <span className={`ds-input ds-input-currency ${error ? "is-error" : ""}`}>
        <span className="ds-input-prefix">R$</span>
        <input
          id={fieldId}
          inputMode="decimal"
          disabled={disabled}
          placeholder={placeholder}
          value={display.replace(/^R\$\s?/, "")}
          onFocus={() =>
            setDraft((valueCents / 100).toFixed(2).replace(".", ","))
          }
          onChange={(event) => {
            setDraft(event.target.value);
            onChangeCents(parseMoneyToCents(event.target.value));
          }}
          onBlur={() => setDraft(null)}
        />
      </span>
    </Field>
  );
}
