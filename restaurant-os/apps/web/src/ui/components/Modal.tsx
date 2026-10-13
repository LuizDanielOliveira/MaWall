import { useSectionPortalTarget } from "../../lib/section-portals";
import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useDialogLifecycle } from "../dialog-lifecycle";
import { applyPressOrigin } from "../press-origin";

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
  className,
  backdropClassName,
  bodyClassName,
  footerClassName,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  size?: ModalSize;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  backdropClassName?: string;
  bodyClassName?: string;
  footerClassName?: string;
}) {
  const { t } = useTranslation();
  const portalTarget = useSectionPortalTarget();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();
  useDialogLifecycle(dialogRef, onClose);
  // Origem da abertura (Movimento Brasa): antes do primeiro quadro, o dialogo
  // descobre onde foi o toque que o abriu e escala a partir dali.
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current);
  }, []);

  if (!portalTarget) return null;
  return createPortal(
    <div
      className={
        backdropClassName
          ? `ds-modal-backdrop ${backdropClassName}`
          : "ds-modal-backdrop"
      }
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`ds-modal ds-modal-${size}${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
      >
        <header className="ds-modal-head">
          {icon && <span className="ds-modal-icon">{icon}</span>}
          <div className="ds-modal-titles">
            <strong id={titleId}>{title}</strong>
            {subtitle && <span id={subtitleId}>{subtitle}</span>}
          </div>
          <button
            type="button"
            className="ds-modal-close"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            <X size={18} />
          </button>
        </header>

        <div className={`ds-modal-body${bodyClassName ? ` ${bodyClassName}` : ""}`}>
          {children}
        </div>

        {footer && (
          <footer className={`ds-modal-foot${footerClassName ? ` ${footerClassName}` : ""}`}>
            {footer}
          </footer>
        )}
      </div>
    </div>,
    portalTarget,
  );
}
