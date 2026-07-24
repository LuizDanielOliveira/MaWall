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
  actions,
  onDismiss,
}: {
  title: string;
  body: string;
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
      <div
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
          <button
            type="button"
            aria-label="Fechar"
            onClick={onDismiss}
          >
            <X size={15} />
          </button>
        </header>
        <p>{body}</p>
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
      </div>
    </div>
  );
}
