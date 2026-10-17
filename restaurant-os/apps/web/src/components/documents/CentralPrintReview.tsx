import { useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { api, type ProductionPrintDispatch } from "../../lib/api";
import type { DesktopBridge } from "../../lib/desktop-bridge";
import type {
  productionPrintKind,
  productionPrintTarget,
  productionPrintRole,
  submitProductionClaim,
  PrintApi,
} from "../../lib/central-print-cycle";

export type CentralPrintAuthority = {
  alive: boolean;
  canKitchen: boolean;
  canBar: boolean;
  canCashier: boolean;
  canReprint: boolean;
};

/** Human recovery is loaded only when its details are opened. */
export default function CentralPrintReview({
  token,
  deviceId,
  bridge,
  items,
  current,
  inFlight,
  busy,
  canReprint,
  setBusy,
  setActionFailed,
  onDispatch,
  printApi,
  protocol,
}: {
  token: string;
  deviceId: string;
  bridge: DesktopBridge;
  items: ProductionPrintDispatch[];
  current: RefObject<CentralPrintAuthority>;
  inFlight: RefObject<boolean>;
  busy: boolean;
  canReprint: boolean;
  setBusy(value: boolean): void;
  setActionFailed(value: boolean): void;
  onDispatch(dispatch: ProductionPrintDispatch, submitted: boolean): void;
  printApi: Pick<PrintApi, "result">;
  protocol: {
    productionPrintKind: typeof productionPrintKind;
    productionPrintTarget: typeof productionPrintTarget;
    productionPrintRole: typeof productionPrintRole;
    submitProductionClaim: typeof submitProductionClaim;
  };
}) {
  const {
    productionPrintKind,
    productionPrintTarget,
    productionPrintRole,
    submitProductionClaim,
  } = protocol;
  const { t } = useTranslation();
  const [review, setReview] = useState<{
    item: ProductionPrintDispatch;
    requestId: string;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [riskAccepted, setRiskAccepted] = useState(false);
  async function confirm(item: ProductionPrintDispatch) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setActionFailed(false);
    try {
      const result = await api.documents.confirmProductionPrint(
        token,
        productionPrintKind(item),
        productionPrintTarget(item),
        item.attempt,
      );
      if (current.current.alive) onDispatch(result, false);
    } catch {
      if (current.current.alive) setActionFailed(true);
    } finally {
      inFlight.current = false;
      if (current.current.alive) setBusy(false);
    }
  }

  async function reprint() {
    if (
      !review ||
      !current.current.canReprint ||
      !bridge ||
      inFlight.current ||
      !riskAccepted ||
      reason.trim().length < 6
    )
      return;
    inFlight.current = true;
    setBusy(true);
    setActionFailed(false);
    const item = review.item;
    const kind = productionPrintKind(item);
    const role = productionPrintRole(kind);
    const isCurrent = () =>
      current.current.alive &&
      current.current.canReprint &&
      (role === "cashier"
        ? current.current.canCashier
        : role === "bar"
          ? current.current.canBar
          : current.current.canKitchen);
    try {
      const routes = await bridge.printing.getRoutes();
      const printerName = routes[role];
      if (!printerName || !isCurrent()) throw new Error("No printer route");
      const targetId = productionPrintTarget(item);
      const claim = await api.documents.reprintProductionPrint(
        token,
        kind,
        targetId,
        {
          deviceId,
          printerName,
          requestId: review.requestId,
          expectedAttempt: item.attempt,
          reason: reason.trim(),
          acknowledgeDuplicateRisk: true,
        },
      );
      const result = await submitProductionClaim({
        claim,
        kind,
        ticketId: targetId,
        bridge,
        api: printApi,
        isCurrent,
      });
      if (!current.current.alive) return;
      onDispatch(result, claim.claimed && result.state === "SUBMITTED");
      setReview(null);
    } catch {
      if (current.current.alive) setActionFailed(true);
    } finally {
      inFlight.current = false;
      if (current.current.alive) setBusy(false);
    }
  }

  function dispatchRow(item: ProductionPrintDispatch) {
    return (
      <li key={item.id}>
        <strong>
          {t("centralPrint.ticket", {
            id: item.referenceCode || productionPrintTarget(item).slice(0, 12),
          })}
        </strong>
        <span>
          {t(
            productionPrintKind(item) === "order-receipt"
              ? "centralPrint.cashier"
              : productionPrintKind(item) === "bar-ticket"
                ? "centralPrint.bar"
                : "centralPrint.kitchen",
          )}{" "}
          · {item.printerName} ·{" "}
          {t(
            item.state === "SUBMITTED"
              ? "centralPrint.submittedState"
              : item.state === "FAILED"
                ? "centralPrint.failed"
                : item.state === "UNCERTAIN"
                  ? "centralPrint.uncertain"
                  : "centralPrint.reserved",
          )}
        </span>
        <div className="central-print-status">
          <button
            type="button"
            disabled={busy}
            onClick={() => void confirm(item)}
          >
            {t("centralPrint.confirmPaper")}
          </button>
          {canReprint && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setReview({ item, requestId: crypto.randomUUID() });
                setReason("");
                setRiskAccepted(false);
                setActionFailed(false);
              }}
            >
              {t("centralPrint.reprint")}
            </button>
          )}
        </div>
        {canReprint && review?.item.id === item.id && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void reprint();
            }}
          >
            <label>
              {t("centralPrint.reason")}
              <input
                value={reason}
                maxLength={240}
                placeholder={t("centralPrint.reasonPlaceholder")}
                onChange={(event) => setReason(event.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={riskAccepted}
                onChange={(event) => setRiskAccepted(event.target.checked)}
                disabled={busy}
              />
              {t("centralPrint.duplicateRisk")}
            </label>
            <button
              type="submit"
              disabled={busy || !riskAccepted || reason.trim().length < 6}
            >
              {t("centralPrint.sendAgain")}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setReview(null)}
            >
              {t("centralPrint.cancel")}
            </button>
          </form>
        )}
      </li>
    );
  }

  return <ul>{items.map(dispatchRow)}</ul>;
}
