import { DialogSurface } from "../../ui/dialog-presence";
import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { trapTabKey } from "../../lib/focus-trap";

/**
 * Modal do módulo Mapa do Salão — substitui window.confirm/alert/prompt
 * (proibidos pela spec). Foco contido, Esc fecha, ações explícitas.
 */
export type FloorModalAction = {
  id: string;
  label: string;
  tone?: "primary" | "danger" | "neutral";
  onSelect: () => void;
};

export function FloorModal({
  title,
  body,
  details,
  footnote,
  actions,
  onDismiss,
}: {
  title: string;
  body: string;
  /**
   * A CONSEQUENCIA, item a item — quantas pessoas, quantos pedidos, quanto de
   * conta. Uma pergunta ("Tem certeza?") nao da ao operador nada para conferir
   * contra a mesa; uma lista de numeros da.
   */
  details?: readonly string[];
  /** Ressalva final: o que NAO da para desfazer depois. */
  footnote?: string;
  actions: FloorModalAction[];
  onDismiss: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    cardRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      className="floor-modal-overlay"
      role="presentation"
      onClick={onDismiss}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onDismiss();
        }
        trapTabKey(event);
      }}
    >
      <DialogSurface as="div"
        ref={cardRef}
        className="floor-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <strong>{title}</strong>
          <button type="button" aria-label="Fechar" onClick={onDismiss}>
            <X size={15} />
          </button>
        </header>
        <p>{body}</p>
        {details && details.length > 0 && (
          <ul className="floor-modal-consequence">
            {details.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {footnote && <p className="floor-modal-footnote">{footnote}</p>}
        <footer>
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              className={`tone-${action.tone ?? "neutral"}`}
              onClick={action.onSelect}
            >
              {action.label}
            </button>
          ))}
        </footer>
      </DialogSurface>
    </div>
  );
}
