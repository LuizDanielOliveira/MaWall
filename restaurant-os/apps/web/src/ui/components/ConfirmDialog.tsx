import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "./Button";
import { Modal } from "./Modal";

/** Confirmacao de acao (sensivel/destrutiva). Pequeno, foco na decisao. */
export function ConfirmDialog({
  title,
  description,
  icon,
  confirmLabel,
  cancelLabel,
  tone = "primary",
  busy = false,
  onConfirm,
  onClose,
}: {
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal
      title={title}
      icon={icon}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel ?? t("ui.confirm.cancel")}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy
              ? t("ui.confirm.processing")
              : (confirmLabel ?? t("ui.confirm.confirm"))}
          </Button>
        </>
      }
    >
      {description && <p className="ds-confirm-desc">{description}</p>}
    </Modal>
  );
}
