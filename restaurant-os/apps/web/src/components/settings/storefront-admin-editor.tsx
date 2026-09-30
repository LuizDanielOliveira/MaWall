import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
export function AdminStatus({
  busy,
  error,
}: {
  busy: boolean;
  error: string | null;
}) {
  const { t } = useTranslation();
  return error ? (
    <p className="sfv__error" role="alert">
      {error}
    </p>
  ) : busy ? (
    <p role="status">{t("storefrontV5.saving")}</p>
  ) : null;
}
export function AdminField({
  field,
  value,
  onChange,
  maxLength,
  type = "text",
  min,
  max,
  disabled,
  required = false,
}: {
  field: string;
  value: string | number;
  onChange: (value: string) => void;
  maxLength?: number;
  type?: string;
  min?: number;
  max?: number;
  disabled?: boolean;
  required?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className="sfv__field">
      <span>{t(`storefrontV5.admin.${field}`)}</span>
      <input
        type={type}
        value={value}
        maxLength={maxLength}
        min={min}
        max={max}
        disabled={disabled}
        required={required}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function AdminCheck({
  field,
  checked,
  onChange,
  disabled,
}: {
  field: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label className="sfv__check">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      {t(`storefrontV5.admin.${field}`)}
    </label>
  );
}
export function AdminActions({
  busy,
  onCancel,
  children,
  saveDisabled = false,
}: {
  busy: boolean;
  onCancel: () => void;
  children?: ReactNode;
  saveDisabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="sfv__actions">
      <button
        type="submit"
        className="cust-primary"
        disabled={busy || saveDisabled}
      >
        {t("storefrontV5.admin.save")}
      </button>
      <button
        type="button"
        className="cust-ghost"
        disabled={busy}
        onClick={onCancel}
      >
        {t("storefrontV5.admin.cancel")}
      </button>
      {children}
    </div>
  );
}
