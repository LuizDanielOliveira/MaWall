/*
 * A CHAVE da casa (role=switch): `aria-checked` troca na hora porque quem a
 * usa grava de forma otimista; o texto ao lado diz o estado em palavras.
 * Comentario sem acento (catraca de i18n).
 */
export function Switch({
  checked,
  label,
  text,
  busy = false,
  disabled = false,
  describedBy,
  onChange,
}: {
  checked: boolean;
  label: string;
  text?: string;
  busy?: boolean;
  disabled?: boolean;
  describedBy?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="cdp-sw"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <i aria-hidden="true" />
      {text && <span>{text}</span>}
    </button>
  );
}
