import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

type ModalSize = "sm" | "md" | "lg";

/** Modal base do Design System (portal, Esc fecha, clique no fundo fecha). */
export function Modal({
  title,
  subtitle,
  icon,
  size = "md",
  onClose,
  footer,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  size?: ModalSize;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="ds-modal-backdrop" onMouseDown={onClose}>
      <div
        className={`ds-modal ds-modal-${size}`}
        role="dialog"
        aria-modal="true"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="ds-modal-head">
          {icon && <span className="ds-modal-icon">{icon}</span>}
          <div className="ds-modal-titles">
            <strong>{title}</strong>
            {subtitle && <span>{subtitle}</span>}
          </div>
          <button
            type="button"
            className="ds-modal-close"
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </header>

        <div className="ds-modal-body">{children}</div>

        {footer && <footer className="ds-modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
