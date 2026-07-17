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
  const [amount, setAmount] = useState("0,00");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const openingAmountCents = parseCashMoney(amount);
    if (openingAmountCents < 0) {
      setError("Informe um valor inicial válido.");
      return;
    }
    const saved = await onSave({
      openingAmountCents,
      note: note.trim() || undefined,
    });
    if (!saved) setError("Não foi possível abrir o caixa.");
  }

  return (
    <CashDialog
      title="Abrir caixa"
      subtitle="Informe o dinheiro inicial da gaveta."
      icon={<CircleDollarSign size={18} />}
      onClose={onClose}
    >
      <form className="cash-form" onSubmit={submit}>
        <label>
          Valor inicial em dinheiro
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            autoFocus
          />
        </label>
        <label>
          Observação
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Opcional"
          />
        </label>
        {error && <div className="cash-form-error">{error}</div>}
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving ? "Abrindo..." : "Abrir caixa"}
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
  const [type, setType] = useState<CashActionType>(initialType);
  const [direction, setDirection] = useState<"IN" | "OUT">("IN");
  const [amount, setAmount] = useState("0,00");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const config = {
    IN: {
      title: "Registrar entrada",
      subtitle: "Suprimento ou entrada manual em dinheiro.",
      icon: <ArrowDownToLine size={18} />,
    },
    OUT: {
      title: "Registrar saída",
      subtitle: "Despesa ou retirada operacional identificada.",
      icon: <ArrowUpFromLine size={18} />,
    },
    WITHDRAWAL: {
      title: "Registrar sangria",
      subtitle: "Retirada de dinheiro para cofre ou segurança.",
      icon: <Banknote size={18} />,
    },
    ADJUSTMENT: {
      title: "Ajustar caixa",
      subtitle: "Correção excepcional com justificativa.",
      icon: <Scale size={18} />,
    },
  }[type];

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const amountCents = parseCashMoney(amount);
    if (amountCents <= 0) {
      setError("Informe um valor maior que zero.");
      return;
    }
    if (type !== "IN" && reason.trim().length < 3) {
      setError("Informe o motivo desta movimentação.");
      return;
    }
    const saved = await onSave({
      type,
      amountCents,
      ...(type === "ADJUSTMENT" ? { adjustmentDirection: direction } : {}),
      reason: reason.trim() || undefined,
      note: note.trim() || undefined,
    });
    if (!saved) setError("Não foi possível registrar a movimentação.");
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
          Tipo
          <select
            value={type}
            onChange={(event) => setType(event.target.value as CashActionType)}
          >
            <option value="IN">Entrada</option>
            <option value="OUT">Saída</option>
            <option value="WITHDRAWAL">Sangria</option>
            <option value="ADJUSTMENT">Ajuste</option>
          </select>
        </label>
        {type === "ADJUSTMENT" && (
          <label>
            Direção do ajuste
            <select
              value={direction}
              onChange={(event) =>
                setDirection(event.target.value as "IN" | "OUT")
              }
            >
              <option value="IN">Aumentar esperado</option>
              <option value="OUT">Reduzir esperado</option>
            </select>
          </label>
        )}
        <label>
          Valor
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            inputMode="decimal"
            autoFocus
          />
        </label>
        <label>
          Motivo
          <input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              type === "IN" ? "Ex.: suprimento de troco" : "Obrigatório"
            }
          />
        </label>
        <label>
          Observação
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Detalhes opcionais"
          />
        </label>
        {error && <div className="cash-form-error">{error}</div>}
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving ? "Registrando..." : "Confirmar"}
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
  const countedCents = parseCashMoney(counted);
  const difference = useMemo(
    () =>
      countedCents >= 0 ? countedCents - summary.cash.expectedCashCents : null,
    [countedCents, summary.cash.expectedCashCents],
  );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (countedCents < 0) {
      setError("Informe o dinheiro contado.");
      return;
    }
    if (summary.totals.pendingBillsCount > 0) {
      setError("Resolva as contas em pagamento antes de fechar.");
      return;
    }
    if (difference !== null && difference !== 0 && note.trim().length < 3) {
      setError("Explique a diferença da gaveta antes de fechar o caixa.");
      return;
    }
    const methodConfirmations = confirmableMethods.map((method) => ({
      method,
      confirmedAmountCents: parseCashMoney(methodAmounts[method] ?? "0"),
    }));
    if (
      methodConfirmations.some(
        (confirmation) => confirmation.confirmedAmountCents < 0,
      )
    ) {
      setError("Confira os valores informados por método.");
      return;
    }
    const saved = await onSave({
      countedCashCents: countedCents,
      note: note.trim() || undefined,
      methodConfirmations,
    });
    if (!saved) setError("Não foi possível fechar o caixa.");
  }

  return (
    <CashDialog
      title="Fechar caixa"
      subtitle="Confira a gaveta antes de encerrar o período."
      icon={<CircleDollarSign size={18} />}
      onClose={onClose}
      wide
    >
      <form className="cash-form cash-close-form" onSubmit={submit}>
        <div className="cash-physical-notice">
          <Banknote size={18} />
          <div>
            <strong>Conte somente o dinheiro físico da gaveta</strong>
            <span>
              Pix, cartão, voucher e cortesia não entram no valor contado.
            </span>
          </div>
        </div>
        <div className="cash-close-summary">
          <span>Dinheiro físico esperado na gaveta</span>
          <strong>{formatCashMoney(summary.cash.expectedCashCents)}</strong>
        </div>
        <label>
          Dinheiro físico contado na gaveta
          <input
            value={counted}
            onChange={(event) => setCounted(event.target.value)}
            inputMode="decimal"
            placeholder="R$ 0,00"
            autoFocus
          />
        </label>
        <DifferencePreview difference={difference} />

        <section className="cash-close-methods">
          <header>
            <div>
              <strong>Conferência por método</strong>
              <span>
                Compare o sistema com a maquininha, banco e vouchers.
              </span>
            </div>
          </header>
          <div className="cash-close-methods-head">
            <span>Método</span>
            <span>Sistema</span>
            <span>Conferido</span>
            <span>Diferença</span>
          </div>
          {confirmableMethods.map((method) => {
            const systemAmount = summary.payments[method].amountCents;
            const confirmedAmount = parseCashMoney(
              methodAmounts[method] ?? "0",
            );
            const methodDifference =
              confirmedAmount < 0 ? null : confirmedAmount - systemAmount;
            return (
              <div className="cash-close-method-row" key={method}>
                <strong>{paymentMethodLabel[method]}</strong>
                <span>{formatCashMoney(systemAmount)}</span>
                <input
                  value={methodAmounts[method] ?? ""}
                  onChange={(event) =>
                    setMethodAmounts((current) => ({
                      ...current,
                      [method]: event.target.value,
                    }))
                  }
                  inputMode="decimal"
                  aria-label={`Valor conferido de ${paymentMethodLabel[method]}`}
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
            <strong>Pendências antes do fechamento</strong>
            <span>
              Contas em pagamento bloqueiam o fechamento. Sessões abertas
              geram aviso operacional.
            </span>
          </header>
          <div>
            <ClosePendingMetric
              label="Conta solicitada"
              value={summary.totals.paymentRequestedBillsCount}
              blocking
            />
            <ClosePendingMetric
              label="Parcialmente paga"
              value={summary.totals.partiallyPaidBillsCount}
              blocking
            />
            <ClosePendingMetric
              label="Paga, não fechada"
              value={summary.totals.paidUnclosedBillsCount}
            />
            <ClosePendingMetric
              label="Sessões abertas"
              value={summary.totals.openSessionsCount}
            />
          </div>
        </section>

        <label>
          Observação do fechamento{" "}
          {difference !== null && difference !== 0 ? "(obrigatória)" : ""}
          <textarea
            rows={3}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={
              difference !== null && difference !== 0
                ? "Explique a sobra ou falta encontrada"
                : "Opcional"
            }
          />
        </label>
        <p className="cash-close-warning">
          Depois de fechado, este caixa não aceitará novos movimentos.
        </p>
        {error && <div className="cash-form-error">{error}</div>}
        <footer>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="is-primary"
            disabled={saving || summary.totals.pendingBillsCount > 0}
          >
            <Save size={15} />
            {saving ? "Fechando..." : "Fechar caixa"}
          </button>
        </footer>
      </form>
    </CashDialog>
  );
}

function DifferencePreview({ difference }: { difference: number | null }) {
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
      ? "Informe o valor contado."
      : difference === 0
        ? "Caixa conferido sem diferença."
        : difference > 0
          ? `Sobra de ${formatCashMoney(difference)}.`
          : `Falta de ${formatCashMoney(Math.abs(difference))}.`;
  return (
    <div className={`cash-difference-preview is-${state}`}>
      <span>Diferença da gaveta</span>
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
          <button type="button" onClick={onClose} aria-label="Fechar">
            <X size={17} />
          </button>
        </header>
        <div className="cash-dialog-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
