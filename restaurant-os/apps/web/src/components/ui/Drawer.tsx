import { X } from "lucide-react";
import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

type DrawerProps = Readonly<{
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}>;

/**
 * Drawer base: o mesmo lifecycle acessível dos modais existentes, com geometria
 * lateral própria. Não implementa um segundo focus trap.
 */
export function Drawer({
  open,
  title,
  description,
  closeLabel,
  onClose,
  children,
  footer,
  className,
}: DrawerProps) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const canRender = open && typeof document !== "undefined";
  useDialogLifecycle(dialogRef, onClose, canRender);

  if (!canRender) return null;

  return createPortal(
    <div
      className="help-drawer-backdrop"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={dialogRef}
        className={`help-drawer${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <header className="help-drawer__header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {description ? <p id={descriptionId}>{description}</p> : null}
          </div>
          <button type="button" onClick={onClose} aria-label={closeLabel}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="help-drawer__body">{children}</div>
        {footer ? <footer className="help-drawer__footer">{footer}</footer> : null}
      </aside>
    </div>,
    document.body,
  );
}
