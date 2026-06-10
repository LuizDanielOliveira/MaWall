import { Check, X } from 'lucide-react';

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
  return (
    <button
      type="button"
      className={checked ? 'menu-availability is-on' : 'menu-availability'}
      role="switch"
      aria-checked={checked}
      aria-label={checked ? 'Marcar como indisponível' : 'Marcar como disponível'}
      title={checked ? 'Disponível para venda' : 'Indisponível para venda'}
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
