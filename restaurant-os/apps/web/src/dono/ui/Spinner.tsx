/**
 * GIRO DE "TRABALHANDO": a unica animacao infinita alem do esqueleto. Pede
 * vaga ao orcamento (6 no maximo); sem vaga, ou com movimento reduzido, fica
 * parado (quem anuncia a espera e o `aria-busy` do controle).
 */
import { useMotionSlot } from "./use-motion-slot";

export function Spinner({ className }: { className?: string }) {
  const spinning = useMotionSlot(true);
  return (
    <svg
      className={`dn-spinner${spinning ? " dn-spinner--on" : ""}${className ? ` ${className}` : ""}`}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" className="dn-spinner__track" />
      <path d="M12 3a9 9 0 0 1 9 9" className="dn-spinner__arc" />
    </svg>
  );
}
