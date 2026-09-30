import { useEffect, useId, useState, type ChangeEvent } from "react";
import { useTranslation } from "react-i18next";
import type { StorefrontConfig, StorefrontConfigInput } from "../../lib/api";

export type StorefrontFieldState = {
  state: "dirty" | "saving" | "saved" | "error";
  message?: string;
  value?: unknown;
};
export type StorefrontBlockProps = {
  data: StorefrontConfig;
  disabled: boolean;
  states: Partial<Record<keyof StorefrontConfigInput, StorefrontFieldState>>;
  onDraft: (patch: Partial<StorefrontConfigInput>) => void;
  onCommit: (patch: Partial<StorefrontConfigInput>) => Promise<boolean>;
};
type FieldProps = StorefrontBlockProps & {
  field: keyof StorefrontConfigInput & keyof StorefrontConfig;
  hint?: string;
};
export function StorefrontFieldStatus({
  states,
  field,
}: Pick<FieldProps, "states" | "field">) {
  const { t } = useTranslation();
  const status = states[field];
  return status ? (
    <small
      className={
        status.state === "error"
          ? "sfv__error"
          : status.state === "dirty"
            ? "sfv__hint"
            : "sfv__saved"
      }
      role={status.state === "error" ? "alert" : "status"}
    >
      {status.message ?? t(`storefrontV5.${status.state}`)}
    </small>
  ) : null;
}
export function StorefrontTextField({
  field,
  data,
  disabled,
  states,
  onDraft,
  onCommit,
  maxLength,
  multiline = false,
  hint,
  sanitize,
}: FieldProps & {
  maxLength: number;
  multiline?: boolean;
  sanitize?: (value: string) => string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const value = String(data[field] ?? "");
  const props = {
    id,
    value,
    maxLength,
    disabled,
    "aria-describedby": `${id}-hint`,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onDraft({
        [field]: sanitize ? sanitize(event.target.value) : event.target.value,
      }),
    onBlur: () => {
      void onCommit({ [field]: value.trim() || null });
    },
  };
  return (
    <div className="sfv__field">
      <label htmlFor={id}>{t(`storefrontV5.fields.${field}`)}</label>
      {multiline ? (
        <textarea {...props} rows={3} />
      ) : (
        <input {...props} type={field === "contactPhone" ? "tel" : "text"} />
      )}
      <p className="sfv__hint" id={`${id}-hint`}>
        {hint ?? t(`storefrontV5.hints.${field}`)}
      </p>
      <StorefrontFieldStatus states={states} field={field} />
    </div>
  );
}
export function StorefrontToggleField({
  field,
  data,
  disabled,
  states,
  onCommit,
  hint,
}: FieldProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="sfv__field">
      <label className="sfv__toggle" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={data[field] === true}
          disabled={disabled}
          aria-describedby={`${id}-hint`}
          onChange={(event) => void onCommit({ [field]: event.target.checked })}
        />
        <span>{t(`storefrontV5.fields.${field}`)}</span>
      </label>
      <p className="sfv__hint" id={`${id}-hint`}>
        {hint ?? t(`storefrontV5.hints.${field}`)}
      </p>
      <StorefrontFieldStatus states={states} field={field} />
    </div>
  );
}
export function StorefrontNumberField({
  field,
  data,
  disabled,
  states,
  onDraft,
  onCommit,
  min,
  max,
  hint,
}: FieldProps & { min: number; max: number }) {
  const { t } = useTranslation();
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const value = data[field];
  const [raw, setRaw] = useState(String(value ?? ""));
  useEffect(() => setRaw(String(value ?? "")), [value]);
  return (
    <div className="sfv__field">
      <label htmlFor={id}>{t(`storefrontV5.fields.${field}`)}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        value={raw}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-hint`}
        onChange={(event) => {
          const text = event.target.value;
          setRaw(text);
          const next = Number(text);
          if (
            text.trim() &&
            Number.isInteger(next) &&
            next >= min &&
            next <= max
          )
            onDraft({ [field]: next });
        }}
        onBlur={() => {
          const next = Number(raw);
          if (
            !raw.trim() ||
            !Number.isInteger(next) ||
            next < min ||
            next > max
          ) {
            setError(t("storefrontV5.range", { min, max }));
            return;
          }
          setError(null);
          void onCommit({ [field]: next });
        }}
      />
      <p className="sfv__hint" id={`${id}-hint`}>
        {hint ?? t(`storefrontV5.hints.${field}`)}
      </p>
      {error ? (
        <p className="sfv__error" role="alert">
          {error}
        </p>
      ) : null}
      <StorefrontFieldStatus states={states} field={field} />
    </div>
  );
}
export function StorefrontSelectField({
  field,
  data,
  disabled,
  states,
  onCommit,
  options,
  hint,
}: FieldProps & { options: readonly (string | number)[] }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="sfv__field">
      <label htmlFor={id}>{t(`storefrontV5.fields.${field}`)}</label>
      <select
        id={id}
        value={String(data[field])}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        onChange={(event) =>
          void onCommit({
            [field]:
              typeof options[0] === "number"
                ? Number(event.target.value)
                : event.target.value,
          })
        }
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {t(`storefrontV5.options.${option}`)}
          </option>
        ))}
      </select>
      <p className="sfv__hint" id={`${id}-hint`}>
        {hint ?? t(`storefrontV5.hints.${field}`)}
      </p>
      <StorefrontFieldStatus states={states} field={field} />
    </div>
  );
}
