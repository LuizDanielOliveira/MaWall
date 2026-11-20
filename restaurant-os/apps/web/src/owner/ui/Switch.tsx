/**
 * CHAVE LIGA/DESLIGA de 56 x 48 (alvo de toque inteiro, trilha de 52 x 32).
 *
 *   <Switch
 *     checked={product.isAvailable}
 *     label={`Vender ${product.name}`}     // o leitor de tela le "Vender X, ligado"
 *     onChange={(next) => save(next)}
 *     busy={saving}                         // trava o toque enquanto grava
 *   />
 *
 * Desligada e VISIVEL: a trilha usa `--ros-text-muted`, com contraste >= 3:1
 * contra o cartao nos dois temas (a sonda mede). Ligada usa `--ros-success`.
 * Feedback no proprio elemento: nada de toast.
 */
export function Switch({
  checked,
  label,
  onChange,
  disabled = false,
  busy = false,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="ow-switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={() => {
        if (!busy) onChange(!checked);
      }}
    >
      <span className="ow-switch__track" aria-hidden="true" />
    </button>
  );
}
