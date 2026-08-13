import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  MAX_MONEY_INPUT_CENTS,
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../formatters";
import { Field } from "./Input";

/** Campo monetario canonico; simbolo e separadores vem da filial. */
export function CurrencyInput({
  valueCents,
  onChangeCents,
  label,
  hint,
  error,
  required,
  placeholder,
  disabled,
  minCents = 0,
  maxCents = MAX_MONEY_INPUT_CENTS,
  allowNegative = false,
}: {
  valueCents: number;
  onChangeCents: (cents: number) => void;
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  minCents?: number;
  maxCents?: number;
  allowNegative?: boolean;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  // Texto editavel; so reformata ao perder o foco.
  const [draft, setDraft] = useState<string | null>(null);
  const display = draft ?? formatCurrency(valueCents);
  const parsed =
    draft === null
      ? null
      : parseMoneyInput(draft, { minCents, maxCents, allowNegative });
  const localError =
    parsed && !parsed.ok ? t(moneyInputErrorKey(parsed.code)) : null;

  return (
    <Field
      label={label}
      hint={hint}
      error={error ?? localError}
      required={required}
      htmlFor={fieldId}
    >
      <span
        className={`ds-input ds-input-currency ${error || localError ? "is-error" : ""}`}
      >
        <input
          id={fieldId}
          inputMode="decimal"
          disabled={disabled}
          placeholder={placeholder}
          value={display}
          aria-invalid={Boolean(error || localError)}
          onFocus={() => setDraft(formatCurrency(valueCents))}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            const result = parseMoneyInput(next, {
              minCents,
              maxCents,
              allowNegative,
            });
            if (result.ok) onChangeCents(result.cents);
          }}
          onBlur={() => {
            if (parsed?.ok) setDraft(null);
          }}
        />
      </span>
    </Field>
  );
}
