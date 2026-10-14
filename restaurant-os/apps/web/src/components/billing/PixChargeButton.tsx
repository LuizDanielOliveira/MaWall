import { DialogPresence } from "../../ui/dialog-presence";
import { useDialogClosing } from "../../ui/dialog-presence-context";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Copy, QrCode, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../auth/use-auth";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { api, type PaymentCharge } from "../../lib/api";
import {
  canOfferPixOnline,
  isPixOnlineUnavailableError,
} from "../../lib/pix-online-capability.js";
import { useToast } from "../../ui/components";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { applyPressOrigin, readRecentPressOrigin } from "../../ui/press-origin";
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
  const effectiveFeatureFlags = useEffectiveFeatureFlags();
  const pixOnlineEnabled = canOfferPixOnline(effectiveFeatureFlags);
  const toast = useToast();
  const queryClient = useQueryClient();
  const [charge, setCharge] = useState<PaymentCharge | null>(null);
  const [creating, setCreating] = useState(false);

  // ORIGEM: o toque no botao e lido AGORA, antes da rede; quando a cobranca
  // responder (segundos depois), o dialogo nasce deste ponto e nao do centro.
  const pressOrigin = useRef<{ x: number; y: number } | null>(null);
  async function createCharge() {
    pressOrigin.current = readRecentPressOrigin();
    if (!pixOnlineEnabled) {
      toast.danger(t("billing.pix.disabled"));
      return;
    }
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
        isPixOnlineUnavailableError(err)
          ? t("billing.pix.disabled")
          : operatorErrorMessage(err, t, t("billing.pix.createError")),
      );
    } finally {
      setCreating(false);
    }
  }

  // Carregamento, API antiga e capability off nao prometem uma cobranca que o
  // servidor recusara. Poll e liquidacao de uma cobranca ja criada continuam
  // no dialogo existente; esta parede governa somente NOVA emissao.
  return (
    <>
      {pixOnlineEnabled && (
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
      )}
      <DialogPresence>
        {charge && (
          <PixChargeDialog
            charge={charge}
            origin={pressOrigin.current}
            onSettled={() => {
              toast.success(t("billing.pix.settled"));
              void queryClient.invalidateQueries({ queryKey: ["bills"] });
              void queryClient.invalidateQueries({ queryKey: ["billing"] });
              setCharge(null);
            }}
            onClose={() => setCharge(null)}
          />
        )}
      </DialogPresence>
    </>
  );
}

function PixChargeDialog({
  charge,
  origin,
  onSettled,
  onClose,
}: {
  charge: PaymentCharge;
  /** Ponto do toque que pediu a cobranca, lido antes da rede responder. */
  origin: { x: number; y: number } | null;
  onSettled: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const toast = useToast();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState(charge);
  const closing = useDialogClosing();
  // Escape fecha e o foco volta ao botao que abriu: `useDialogLifecycle`.
  useDialogLifecycle(dialogRef, onClose);
  // ORIGEM (Movimento Brasa): o dialogo nasce no botao "Pix integrado" que o
  // abriu. O toque foi lido no clique (antes de a cobranca ir a rede, que
  // leva mais que os 800 ms de validade do toque) e chega por `origin`;
  // `applyPressOrigin` escreve `--ros-origin-x/y` antes do primeiro quadro e a
  // folha da Conta (`.pix-dialog`, billing-v2.css) escala a partir dali na
  // mola. Sem toque (teclado), do centro.
  useLayoutEffect(() => {
    if (dialogRef.current) applyPressOrigin(dialogRef.current, origin);
    // A origem e do toque que abriu: nao muda enquanto o dialogo vive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!token || closing) return;
    if (current.status === "SETTLED") {
      onSettled();
      return;
    }
    if (current.status === "EXPIRED" || current.status === "FAILED") return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const refreshed = await api.payments.refreshCharge(token, current.id);
        if (!cancelled) setCurrent(refreshed);
      } catch {
        /* rede oscilou: proxima volta tenta de novo */
      }
    }, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, current.id, current.status, closing]);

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
      className="doc-modal-backdrop pix-dialog-backdrop"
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
