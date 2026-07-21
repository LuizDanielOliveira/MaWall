import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Copy, QrCode, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../auth/auth-context";
import { api, ApiError, type PaymentCharge } from "../../lib/api";
import { useToast } from "../../ui/components";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { formatMoney } from "./billing.utils";

const POLL_MS = 3_000;

/**
 * M3 — botao "Pix integrado": gera a cobranca PagSeguro da conta, mostra o
 * copia-e-cola/QR e faz poll ate liquidar. Sem PAGSEGURO_TOKEN no servidor,
 * o clique explica o desligado (o registro externo continua no form ao lado).
 */
export function PixChargeButton({
  billId,
  remainingCents,
  billSplitId,
  disabled,
}: {
  billId: string;
  remainingCents: number;
  billSplitId?: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [charge, setCharge] = useState<PaymentCharge | null>(null);
  const [creating, setCreating] = useState(false);

  async function createCharge() {
    if (!token || creating || remainingCents <= 0) return;
    setCreating(true);
    try {
      const created = await api.payments.createPixCharge(
        token,
        billId,
        remainingCents,
        billSplitId,
      );
      setCharge(created);
    } catch (err) {
      toast.danger(
        err instanceof ApiError && err.status === 503
          ? t("billing.pix.disabled")
          : err instanceof Error
            ? err.message
            : t("billing.pix.createError"),
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="ds-btn ds-btn-secondary"
        onClick={createCharge}
        disabled={disabled || creating || remainingCents <= 0}
        aria-busy={creating}
      >
        <QrCode size={16} />
        {creating ? t("billing.pix.creating") : t("billing.pix.button")}
      </button>
      {charge && (
        <PixChargeDialog
          charge={charge}
          onSettled={() => {
            toast.success(t("billing.pix.settled"));
            void queryClient.invalidateQueries({ queryKey: ["bills"] });
            void queryClient.invalidateQueries({ queryKey: ["billing"] });
            setCharge(null);
          }}
          onClose={() => setCharge(null)}
        />
      )}
    </>
  );
}

function PixChargeDialog({
  charge,
  onSettled,
  onClose,
}: {
  charge: PaymentCharge;
  onSettled: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const toast = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState(charge);
  useDialogLifecycle(dialogRef, onClose);

  useEffect(() => {
    if (!token) return;
    if (current.status === "SETTLED") {
      onSettled();
      return;
    }
    if (current.status === "EXPIRED" || current.status === "FAILED") return;
    const timer = window.setInterval(async () => {
      try {
        const refreshed = await api.payments.refreshCharge(token, current.id);
        setCurrent(refreshed);
      } catch {
        /* rede oscilou: proxima volta tenta de novo */
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, current.id, current.status]);

  async function copyCode() {
    if (!current.qrText) return;
    try {
      await navigator.clipboard.writeText(current.qrText);
      toast.success(t("billing.pix.copied"));
    } catch {
      toast.danger(t("billing.pix.copyError"));
    }
  }

  return createPortal(
    <div
      className="doc-modal-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="doc-modal pix-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("billing.pix.dialogAria")}
        tabIndex={-1}
      >
        <header className="doc-modal-head">
          <strong>{t("billing.pix.title")}</strong>
          <button
            type="button"
            className="doc-modal-close"
            onClick={onClose}
            aria-label={t("billing.pix.close")}
          >
            <X size={18} />
          </button>
        </header>
        <div className="pix-dialog-body">
          <p className="pix-dialog-amount">
            {formatMoney(current.amountCents)}
          </p>
          {current.qrImageUrl && (
            <img
              className="pix-dialog-qr"
              src={current.qrImageUrl}
              alt={t("billing.pix.qrAlt")}
            />
          )}
          {current.qrText && (
            <button
              type="button"
              className="ds-btn ds-btn-secondary pix-dialog-copy"
              onClick={copyCode}
            >
              <Copy size={15} />
              {t("billing.pix.copy")}
            </button>
          )}
          <p className="pix-dialog-status" role="status">
            {current.status === "PAID" ? (
              <>
                <CheckCircle2 size={15} /> {t("billing.pix.paidSettling")}
              </>
            ) : current.status === "EXPIRED" ? (
              t("billing.pix.expired")
            ) : current.status === "FAILED" ? (
              t("billing.pix.failed")
            ) : (
              t("billing.pix.waiting")
            )}
          </p>
        </div>
      </div>
    </div>,
    document.body,
  );
}
