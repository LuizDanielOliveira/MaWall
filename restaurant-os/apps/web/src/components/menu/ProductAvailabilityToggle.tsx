import { Check, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function ProductAvailabilityToggle({
  checked,
  disabled,
  busy,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation();

  return (
    <button
      type="button"
      className={checked ? 'menu-availability is-on' : 'menu-availability'}
      role="switch"
      aria-checked={checked}
      aria-label={
        checked
          ? t('menu.availabilityToggle.markUnavailable')
          : t('menu.availabilityToggle.markAvailable')
      }
      title={
        checked
          ? t('menu.availabilityToggle.availableTitle')
          : t('menu.availabilityToggle.unavailableTitle')
      }
      disabled={disabled || busy}
      onClick={(event) => {
        event.stopPropagation();
        onChange(!checked);
      }}
    >
      <span>{checked ? <Check size={12} /> : <X size={12} />}</span>
    </button>
  );
}
