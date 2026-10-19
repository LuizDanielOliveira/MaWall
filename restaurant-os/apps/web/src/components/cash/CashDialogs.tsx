import "./substrate.css";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Banknote,
  CircleDollarSign,
  Save,
  Scale,
  X,
} from "lucide-react";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type {
  CashRegisterSummary,
  PaymentMethod,
} from "../../lib/api";
import {
  cashMoneyInput,
  formatCashMoney,
  parseCashMoney,
  paymentMethodLabel,
} from "./cash.utils";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";

const confirmableMethods: PaymentMethod[] = [
  "CREDIT_MACHINE",
  "DEBIT_MACHINE",
  "PIX_EXTERNAL",
  "VOUCHER",
];

export function OpenCashDialog({
  saving,
  onSave,
  onClose,
}: {
  saving: boolean;
  onSave: (input: {
    openingAmountCents: number;
    note?: string;
  }) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [amount, setAmount] = useState(() => cashMoneyInput());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const openingAmountCents = parseCashMoney(amount);
    if (openingAmountCents === null) {
      setError(t("cash.dialogs.open.errorInvalidAmount"));
      return;
    }
    const saved = await onSave({
      openingAmountCents,
      note: note.trim() || undefined,
    });
    if (!saved) setError(t("cash.dialogs.open.errorOpenFailed"));
  }

  return (
    <CashDialog
      title={t("cash.dialogs.open.title")}
      subtitle={t("cash.dialogs.open.subtitle")}
      icon={<CircleDollarSign size={18} />}
      onClose={onClose}
    >
      <form className="cash-form" onSubmit={submit}>
        <label>
          {t("cash.dialogs.open.openingAmount")}
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value.slice(0, 128))}
            inputMode="decimal"
            aria-invalid={parseCashMoney(amount) === null}
            autoFocus
          />
        </label>
        <label>
          {t("cash.dialogs.note")}
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("cash.dialogs.optional")}
          />
        </label>
        {error && <div className="cash-form-error">{error}</div>}
        <footer>
          <button type="button" onClick={onClose}>
            {t("cash.dialogs.cancel")}
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving
              ? t("cash.dialogs.open.opening")
              : t("cash.dialogs.open.confirm")}
          </button>
        </footer>
      </form>
    </CashDialog>
  );
}

export type CashActionType = "IN" | "OUT" | "WITHDRAWAL" | "ADJUSTMENT";

export function CashMovementDialog({
  initialType,
  saving,
  onSave,
  onClose,
}: {
  initialType: CashActionType;
  saving: boolean;
  onSave: (input: {
    type: CashActionType;
    amountCents: number;
    adjustmentDirection?: "IN" | "OUT";
    reason?: string;
    note?: string;
  }) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [type, setType] = useState<CashActionType>(initialType);
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [amount, setAmount] = useState(() => cashMoneyInput());
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const config = {
    IN: {
      title: t("cash.dialogs.movement.inTitle"),
      subtitle: t("cash.dialogs.movement.inSubtitle"),
      icon: <ArrowDownToLine size={18} />,
    },
    OUT: {
      title: t("cash.dialogs.movement.outTitle"),
      subtitle: t("cash.dialogs.movement.outSubtitle"),
      icon: <ArrowUpFromLine size={18} />,
    },
    WITHDRAWAL: {
      title: t("cash.dialogs.movement.withdrawalTitle"),
      subtitle: t("cash.dialogs.movement.withdrawalSubtitle"),
      icon: <Banknote size={18} />,
    },
    ADJUSTMENT: {
      title: t("cash.dialogs.movement.adjustmentTitle"),
      subtitle: t("cash.dialogs.movement.adjustmentSubtitle"),
      icon: <Scale size={18} />,
    },
  }[type];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const amountCents = parseCashMoney(amount);
    if (amountCents === null || amountCents <= 0) {
      setError(t("cash.dialogs.movement.errorAmount"));
      return;
    }
    if (type !== "IN" && reason.trim().length < 3) {
      setError(t("cash.dialogs.movement.errorReason"));
      return;
    }
    const saved = await onSave({
      type,
      amountCents,
      ...(type === "ADJUSTMENT" ? { adjustmentDirection: direction } : {}),
      reason: reason.trim() || undefined,
      note: note.trim() || undefined,
    });
    if (!saved) setError(t("cash.dialogs.movement.errorSaveFailed"));
  }

  return (
    <CashDialog
      title={config.title}
      subtitle={config.subtitle}
      icon={config.icon}
      onClose={onClose}
    >
      <form className="cash-form" onSubmit={submit}>
        <label>
          {t("cash.dialogs.movement.type")}
          <select
            value={type}
            onChange={(event) => setType(event.target.value as CashActionType)}
          >
            <option value="IN">{t("cash.movement.in")}</option>
            <option value="OUT">{t("cash.movement.out")}</option>
            <option value="WITHDRAWAL">{t("cash.movement.withdrawal")}</option>
            <option value="ADJUSTMENT">{t("cash.movement.adjustment")}</option>
          </select>
        </label>
        {type === "ADJUSTMENT" && (
          <label>
            {t("cash.dialogs.movement.adjustmentDirection")}
            <select
              value={direction}
              onChange={(event) =>
                setDirection(event.target.value as "IN" | "OUT")
              }
            >
              <option value="IN">
                {t("cash.dialogs.movement.increaseExpected")}
              </option>
              <option value="OUT">
                {t("cash.dialogs.movement.reduceExpected")}
              </option>
            </select>
          </label>
        )}
        <label>
          {t("cash.dialogs.movement.amount")}
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value.slice(0, 128))}
            inputMode="decimal"
            aria-invalid={parseCashMoney(amount) === null}
            autoFocus
          />
        </label>
        <label>
          {t("cash.dialogs.movement.reason")}
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              type === "IN"
                ? t("cash.dialogs.movement.reasonPlaceholderIn")
                : t("cash.dialogs.movement.reasonRequired")
            }
          />
        </label>
        <label>
          {t("cash.dialogs.note")}
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("cash.dialogs.movement.detailsOptional")}
          />
        </label>
        {error && <div className="cash-form-error">{error}</div>}
        <footer>
          <button type="button" onClick={onClose}>
            {t("cash.dialogs.cancel")}
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving
              ? t("cash.dialogs.movement.registering")
              : t("cash.dialogs.movement.confirm")}
          </button>
        </footer>
      </form>
    </CashDialog>
  );
}

export function CloseCashDialog({
  summary,
  saving,
  onSave,
  onClose,
}: {
  summary: CashRegisterSummary;
  saving: boolean;
  onSave: (input: {
    countedCashCents: number;
    note?: string;
    methodConfirmations?: Array<{
      method: PaymentMethod;
      confirmedAmountCents: number;
    }>;
  }) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [counted, setCounted] = useState("");
  const [methodAmounts, setMethodAmounts] = useState<Record<string, string>>(
    () =>
      Object.fromEntries(
        confirmableMethods.map((method) => [
          method,
          cashMoneyInput(summary.payments[method].amountCents),
        ]),
      ),
  );
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  /**
   * Conferencia CEGA: o esperado e a diferenca so aparecem depois que o
   * contado foi confirmado, e a partir dai o contado nao muda. Antes, o
   * esperado ficava acima do campo e a diferenca caia a zero conforme se
   * digitava — uma contagem que "batia" nao provava nada, e a nota obrigatoria
   * na divergencia era o incentivo exato para digitar o numero que a dispensa.
   */
  const [revealed, setRevealed] = useState(false);
  const countedCents = parseCashMoney(counted);
  const difference = useMemo(
    () =>
      countedCents === null
        ? null
        : countedCents - summary.cash.expectedCashCents,
    [countedCents, summary.cash.expectedCashCents],
  );

  function confirmCount() {
    if (countedCents === null) {
      setError(t("cash.dialogs.close.errorCounted"));
      return;
    }
    setError(null);
    setRevealed(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    // Enter no campo do contado, antes de revelar, confirma a contagem — nao
    // fecha o caixa.
    if (!revealed) {
      confirmCount();
      return;
    }
    if (countedCents === null) {
      setError(t("cash.dialogs.close.errorCounted"));
      return;
    }
    if (summary.totals.pendingBillsCount > 0) {
      setError(t("cash.dialogs.close.errorPendingBills"));
      return;
    }
    if (difference !== null && difference !== 0 && note.trim().length < 3) {
      setError(t("cash.dialogs.close.errorNoteRequired"));
      return;
    }
    const parsedMethodConfirmations = confirmableMethods.map((method) => ({
      method,
      confirmedAmountCents: parseCashMoney(
        methodAmounts[method] ?? cashMoneyInput(),
      ),
    }));
    if (
      parsedMethodConfirmations.some(
        (confirmation) => confirmation.confirmedAmountCents === null,
      )
    ) {
      setError(t("cash.dialogs.close.errorMethodValues"));
      return;
    }
    const methodConfirmations = parsedMethodConfirmations.map(
      ({ method, confirmedAmountCents }) => ({
        method,
        confirmedAmountCents: confirmedAmountCents as number,
      }),
    );
    const saved = await onSave({
      countedCashCents: countedCents,
      note: note.trim() || undefined,
      methodConfirmations,
    });
    if (!saved) setError(t("cash.dialogs.close.errorCloseFailed"));
  }

  return (
    <CashDialog
      title={t("cash.dialogs.close.title")}
      subtitle={t("cash.dialogs.close.subtitle")}
      icon={<CircleDollarSign size={18} />}
      onClose={onClose}
      wide
    >
      <form className="cash-form cash-close-form" onSubmit={submit}>
        <div className="cash-physical-notice">
          <Banknote size={18} />
          <div>
            <strong>{t("cash.dialogs.close.physicalNoticeTitle")}</strong>
            <span>{t("cash.dialogs.close.physicalNoticeBody")}</span>
          </div>
        </div>
        {revealed && (
          <div className="cash-close-summary">
            <span>{t("cash.dialogs.close.expectedCash")}</span>
            <strong>{formatCashMoney(summary.cash.expectedCashCents)}</strong>
          </div>
        )}
        <label>
          {t("cash.dialogs.close.countedCash")}
          <input
            value={counted}
            onChange={(event) => setCounted(event.target.value)}
            inputMode="decimal"
            placeholder={cashMoneyInput()}
            aria-invalid={countedCents === null}
            aria-describedby="cash-close-count-hint"
            readOnly={revealed}
            autoFocus
          />
        </label>
        {revealed ? (
          <>
            <DifferencePreview difference={difference} />
            <small className="cash-close-locked" id="cash-close-count-hint">
              {t("cash.dialogs.close.countedLocked")}
            </small>
          </>
        ) : (
          <div
            className="cash-difference-preview is-blind"
            id="cash-close-count-hint"
          >
            <span>{t("cash.dialogs.close.blindTitle")}</span>
            <button
              type="button"
              className="is-primary"
              onClick={confirmCount}
              disabled={countedCents === null}
            >
              {t("cash.dialogs.close.confirmCount")}
            </button>
            <small>{t("cash.dialogs.close.blindHint")}</small>
          </div>
        )}

        <section className="cash-close-methods">
          <header>
            <div>
              <strong>{t("cash.dialogs.close.methodsTitle")}</strong>
              <span>{t("cash.dialogs.close.methodsHint")}</span>
            </div>
          </header>
          <div className="cash-close-methods-head">
            <span>{t("cash.common.method")}</span>
            <span>{t("cash.common.system")}</span>
            <span>{t("cash.common.confirmed")}</span>
            <span>{t("cash.common.difference")}</span>
          </div>
          {confirmableMethods.map((method) => {
            const systemAmount = summary.payments[method].amountCents;
            const confirmedAmount = parseCashMoney(
              methodAmounts[method] ?? cashMoneyInput(),
            );
            const methodDifference =
              confirmedAmount === null
                ? null
                : confirmedAmount - systemAmount;
            return (
              <div className="cash-close-method-row" key={method}>
                <strong>{paymentMethodLabel(t, method)}</strong>
                <span>{formatCashMoney(systemAmount)}</span>
                <input
                  value={methodAmounts[method] ?? ""}
                  onChange={(event) =>
                    setMethodAmounts((current) => ({
                      ...current,
                      [method]: event.target.value.slice(0, 128),
                    }))
                  }
                  inputMode="decimal"
                  aria-invalid={confirmedAmount === null}
                  aria-label={t("cash.dialogs.close.confirmedAria", {
                    method: paymentMethodLabel(t, method),
                  })}
                />
                <span
                  className={
                    methodDifference === 0
                      ? "is-positive"
                      : methodDifference != null && methodDifference < 0
                        ? "is-negative"
                        : "is-warning"
                  }
                >
                  {methodDifference == null
                    ? "—"
                    : formatCashMoney(methodDifference)}
                </span>
              </div>
            );
          })}
        </section>

        <section className="cash-close-pending">
          <header>
            <strong>{t("cash.dialogs.close.pendingTitle")}</strong>
            <span>{t("cash.dialogs.close.pendingHint")}</span>
          </header>
          <div>
            <ClosePendingMetric
              label={t("cash.dialogs.close.pendingRequested")}
              value={summary.totals.paymentRequestedBillsCount}
              blocking
            />
            <ClosePendingMetric
              label={t("cash.dialogs.close.pendingPartial")}
              value={summary.totals.partiallyPaidBillsCount}
              blocking
            />
            <ClosePendingMetric
              label={t("cash.dialogs.close.pendingPaidUnclosed")}
              value={summary.totals.paidUnclosedBillsCount}
            />
            <ClosePendingMetric
              label={t("cash.dialogs.close.pendingOpenSessions")}
              value={summary.totals.openSessionsCount}
            />
          </div>
        </section>

        <label>
          {t("cash.dialogs.close.closingNote")}{" "}
          {difference !== null && difference !== 0
            ? t("cash.dialogs.close.requiredSuffix")
            : ""}
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={
              difference !== null && difference !== 0
                ? t("cash.dialogs.close.explainDifference")
                : t("cash.dialogs.optional")
            }
          />
        </label>
        <p className="cash-close-warning">
          {t("cash.dialogs.close.closeWarning")}
        </p>
        {error && <div className="cash-form-error">{error}</div>}
        <footer>
          <button type="button" onClick={onClose}>
            {t("cash.dialogs.cancel")}
          </button>
          <button
            type="submit"
            className="is-primary"
            disabled={
              saving || !revealed || summary.totals.pendingBillsCount > 0
            }
          >
            <Save size={15} />
            {saving
              ? t("cash.dialogs.close.closing")
              : t("cash.dialogs.close.confirm")}
          </button>
        </footer>
      </form>
    </CashDialog>
  );
}

function DifferencePreview({ difference }: { difference: number | null }) {
  const { t } = useTranslation();
  const state =
    difference === null
      ? "pending"
      : difference === 0
        ? "ok"
        : difference > 0
          ? "over"
          : "short";
  const message =
    difference === null
      ? t("cash.dialogs.close.promptCounted")
      : difference === 0
        ? t("cash.dialogs.close.noDifference")
        : difference > 0
          ? t("cash.dialogs.close.surplus", {
              amount: formatCashMoney(difference),
            })
          : t("cash.dialogs.close.shortage", {
              amount: formatCashMoney(Math.abs(difference)),
            });
  return (
    <div className={`cash-difference-preview is-${state}`}>
      <span>{t("cash.dialogs.close.differenceLabel")}</span>
      <strong>{difference === null ? "—" : formatCashMoney(difference)}</strong>
      <small>{message}</small>
    </div>
  );
}

function ClosePendingMetric({
  label,
  value,
  blocking = false,
}: {
  label: string;
  value: number;
  blocking?: boolean;
}) {
  return (
    <div className={blocking && value > 0 ? "is-blocking" : ""}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function CashDialog({
  title,
  subtitle,
  icon,
  onClose,
  wide = false,
  children,
}: {
  title: string;
  subtitle: string;
  icon: ReactNode;
  onClose: () => void;
  wide?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const subtitleId = useId();
  useDialogLifecycle(dialogRef, onClose);

  return createPortal(
    <div
      className="cash-dialog-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        className={wide ? "cash-dialog is-wide" : "cash-dialog"}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitleId}
        tabIndex={-1}
      >
        <header>
          <span>{icon}</span>
          <div>
            <h3 id={titleId}>{title}</h3>
            <p id={subtitleId}>{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("cash.dialogs.closeAria")}
          >
            <X size={17} />
          </button>
        </header>
        <div className="cash-dialog-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
