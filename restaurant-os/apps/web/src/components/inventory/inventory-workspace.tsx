import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

export function InventoryPagination({
  page,
  total,
  pageSize,
  onPage,
  loading = false,
}: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
  loading?: boolean;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <footer
      className="inventory-pagination"
      aria-label={t("inventory.workspace.pagination")}
    >
      <span aria-live="polite">
        {t("inventory.workspace.range", {
          start: total ? (page - 1) * pageSize + 1 : 0,
          end: Math.min(page * pageSize, total),
          total,
        })}
      </span>
      <div>
        <button
          type="button"
          disabled={page <= 1 || loading}
          onClick={() => onPage(page - 1)}
          aria-label={t("inventory.workspace.previous")}
        >
          <ChevronLeft size={16} />
        </button>
        <span>{t("inventory.workspace.page", { page, pages })}</span>
        <button
          type="button"
          disabled={page >= pages || loading}
          onClick={() => onPage(page + 1)}
          aria-label={t("inventory.workspace.next")}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </footer>
  );
}

export function InventoryLayer({
  title,
  onClose,
  children,
  busy = false,
  className = "",
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  busy?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement | null>(null);
  const titleId = useId();
  useDialogLifecycle(ref, () => {
    if (!busy) onClose();
  });
  return createPortal(
    <div
      className="inventory-dialog-backdrop inventory-layer-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={ref}
        className={`inventory-dialog inventory-layer ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
        tabIndex={-1}
      >
        <header>
          <h3 id={titleId}>{title}</h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t("inventory.dialogs.shell.close")}
          >
            <X size={18} />
          </button>
        </header>
        <div className="inventory-dialog-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
