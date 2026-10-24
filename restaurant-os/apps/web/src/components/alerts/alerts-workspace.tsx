import { useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

export function AlertsLayer({
  title,
  children,
  onClose,
  busy = false,
  className = "",
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLElement | null>(null);
  const id = useId();
  useDialogLifecycle(ref, () => {
    if (!busy) onClose();
  });
  return createPortal(
    <div
      className="atw-layer-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        aria-busy={busy || undefined}
        tabIndex={-1}
        className={`atw-layer ${className}`}
      >
        <header>
          <h3 id={id}>{title}</h3>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={t("alerts.center.close")}
          >
            <X size={18} />
          </button>
        </header>
        <div className="atw-layer-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}

export function AlertsPagination({
  page,
  total,
  size,
  onPage,
}: {
  page: number;
  total: number;
  size: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <footer
      className="atw-pagination"
      aria-label={t("alerts.workspace.pagination")}
    >
      <span>
        {t("alerts.workspace.range", {
          start: total ? (page - 1) * size + 1 : 0,
          end: Math.min(page * size, total),
          total,
        })}
      </span>
      <div>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label={t("alerts.workspace.previous")}
        >
          <ChevronLeft size={16} />
        </button>
        <span>
          {page} / {pages}
        </span>
        <button
          type="button"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
          aria-label={t("alerts.workspace.next")}
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </footer>
  );
}
