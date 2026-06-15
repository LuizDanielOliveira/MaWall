import type { ReactNode } from "react";
import { Button } from "./Button";
import { Modal } from "./Modal";

/** Confirmação de ação (sensível/destrutiva). Pequeno, foco na decisão. */
export function ConfirmDialog({
  title,
  description,
  icon,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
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
  return (
    <Modal
      title={title}
      icon={icon}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? "Processando…" : confirmLabel}
          </Button>
        </>
      }
    >
      {description && <p className="ds-confirm-desc">{description}</p>}
    </Modal>
  );
}
