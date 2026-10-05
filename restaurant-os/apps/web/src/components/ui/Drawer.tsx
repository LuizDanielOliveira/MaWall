import { useSectionPortalTarget } from "../../lib/section-portals";
import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

/*
 * SAIDA ANIMADA. O Drawer recebe `open`, entao ele pode ficar montado por
 * um instante depois de `open` virar false, com a classe `is-closing`, e a
 * folha desliza de volta (help.css). Movimento reduzido ou aba oculta:
 * desmonta na hora — o CSS ja nao anima e ninguem esta olhando.
 */
const CLOSE_MS = 220;

function useDeferredClose(open: boolean) {
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setClosing(false);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const reduce =
      document.hidden ||
      (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ??
        false);
    if (reduce) return;
    setClosing(true);
    const timer = window.setTimeout(() => setClosing(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);
  return closing;
}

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
 * Drawer base: o mesmo lifecycle acessivel dos modais existentes, com geometria
 * lateral propria. Nao implementa um segundo focus trap.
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
  const portalTarget = useSectionPortalTarget();
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const canRender = open && typeof document !== "undefined";
  const closing = useDeferredClose(open);
  useDialogLifecycle(dialogRef, onClose, canRender);

  if (!canRender && !closing) return null;

  if (!portalTarget) return null;
  return createPortal(
    <div
      className={`help-drawer-backdrop${closing ? " is-closing" : ""}`}
      data-ui-scope="portal"
      aria-hidden={closing || undefined}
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
    portalTarget,
  );
}
