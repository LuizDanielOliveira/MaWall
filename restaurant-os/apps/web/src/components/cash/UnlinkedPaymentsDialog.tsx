import "./substrate.css";
import { Ban, CheckCheck, Link2, Link2Off, Wallet } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { UnlinkedPaymentRecord } from "../../lib/api";
import { CashDialog } from "./CashDialogs";
import { formatCashDate, formatCashMoney, paymentMethodLabel } from "./cash.utils";

type RegisterOption = { id: string; name: string; status: string };

/**
 * Pagamentos sem destino — e as QUATRO saidas possiveis.
 *
 * Vincular a um caixa e conferir por fora ja existiam. A carteira entrou porque
 * as duas anteriores exigem uma decisao que nem sempre existe no momento: "a
 * qual caixa isto pertence?" pode nao ter resposta as onze da noite, e
 * "conferido fora" fecha a pendencia sem dizer onde o dinheiro esta. A carteira
 * mantem o dinheiro visivel, com saldo, ate a resposta aparecer.
 */
export function UnlinkedPaymentsDialog({
  records,
  registers,
  busy,
  onLink,
  onReviewOutside,
  onHoldInWallet,
  onIgnore,
  onClose,
}: {
  records: UnlinkedPaymentRecord[];
  registers: RegisterOption[];
  busy: boolean;
  onLink: (cashRegisterId: string, paymentIds: string[]) => void;
  onReviewOutside: (paymentIds: string[]) => void;
  onHoldInWallet: (paymentIds: string[], reason: string) => void;
  onIgnore: (paymentIds: string[], note: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [walletReason, setWalletReason] = useState("");
  const [target, setTarget] = useState<string>(
    () => registers.find((r) => r.status === "OPEN")?.id ?? registers[0]?.id ?? "",
  );

  const total = useMemo(
    () => records.reduce((sum, r) => sum + r.amountCents, 0),
    [records],
  );
  const totalSelected = useMemo(
    () =>
      records
        .filter((r) => selected.has(r.id))
        .reduce((sum, r) => sum + r.amountCents, 0),
    [records, selected],
  );

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected((current) =>
      current.size === records.length
        ? new Set()
        : new Set(records.map((r) => r.id)),
    );
  }

  const hasSelection = selected.size > 0 && !busy;
  const canLink = target !== "" && hasSelection;
  const canIgnore = hasSelection && note.trim().length >= 3;
  const hasPendingSelection = records.some((record) =>
    selected.has(record.id) && record.method === "PENDING",
  );
  const canHold = hasSelection && !hasPendingSelection && walletReason.trim().length >= 3;

  return (
    <CashDialog
      title={t("cash.unlinked.title")}
      subtitle={t("cash.unlinked.subtitle", {
        count: records.length,
        amount: formatCashMoney(total),
      })}
      icon={<Link2Off size={18} />}
      wide
      onClose={onClose}
    >
      <div className="cash-unlinked-list">
        <label className="cash-unlinked-row cash-unlinked-allrow">
          <input
            type="checkbox"
            checked={selected.size === records.length && records.length > 0}
            onChange={toggleAll}
          />
          <span>{t("cash.unlinked.selectAll")}</span>
        </label>
        {records.map((record) => (
          <label key={record.id} className="cash-unlinked-row">
            <input
              type="checkbox"
              checked={selected.has(record.id)}
              onChange={() => toggle(record.id)}
            />
            <div className="cash-unlinked-info">
              <strong>
                {record.tableCode
                  ? t("cash.unlinked.table", { code: record.tableCode })
                  : t("cash.unlinked.billFallback")}{" "}
                · {paymentMethodLabel(t, record.method)}
              </strong>
              <span>
                {formatCashDate(t, record.createdAt)}
                {record.createdByName ? ` · ${record.createdByName}` : ""}
              </span>
            </div>
            <strong className="cash-unlinked-value">
              {formatCashMoney(record.amountCents)}
            </strong>
          </label>
        ))}
      </div>

      <footer className="cash-unlinked-foot">
        <label className="cash-unlinked-target">
          {t("cash.unlinked.linkTarget")}
          <select
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            {registers.length === 0 && (
              <option value="">{t("cash.unlinked.noRegister")}</option>
            )}
            {registers.map((register) => (
              <option key={register.id} value={register.id}>
                {register.name}
                {register.status === "OPEN"
                  ? ` ${t("cash.unlinked.openSuffix")}`
                  : ` ${t("cash.unlinked.closedSuffix")}`}
              </option>
            ))}
          </select>
        </label>
        <div className="cash-unlinked-actions">
          <span className="cash-unlinked-selected">
            {t("cash.unlinked.selected", { count: selected.size })} ·{" "}
            {formatCashMoney(totalSelected)}
          </span>
          <button
            type="button"
            className="cash-unlinked-outside"
            disabled={!hasSelection}
            onClick={() => onReviewOutside([...selected])}
            title={t("cash.unlinked.reviewedOutsideTitle")}
          >
            <CheckCheck size={16} />
            {t("cash.unlinked.reviewedOutside")}
          </button>
          <button
            type="button"
            className="is-primary"
            disabled={!canLink}
            onClick={() => onLink(target, [...selected])}
          >
            <Link2 size={16} />
            {busy ? t("cash.unlinked.linking") : t("cash.unlinked.linkAction")}
          </button>
        </div>
      </footer>

      <div className="cash-unlinked-ignore">
        <input
          value={walletReason}
          placeholder={t("cash.unlinked.walletPlaceholder")}
          onChange={(event) => setWalletReason(event.target.value)}
        />
        <button
          type="button"
          className="cash-unlinked-wallet-btn"
          disabled={!canHold}
          onClick={() => onHoldInWallet([...selected], walletReason.trim())}
          title={t(hasPendingSelection ? "cash.unlinked.pendingCannotWallet" : "cash.unlinked.walletTitle")}
        >
          <Wallet size={15} />
          {t("cash.unlinked.wallet")}
        </button>
      </div>

      <div className="cash-unlinked-ignore">
        <input
          value={note}
          placeholder={t("cash.unlinked.ignorePlaceholder")}
          onChange={(event) => setNote(event.target.value)}
        />
        <button
          type="button"
          className="cash-unlinked-ignore-btn"
          disabled={!canIgnore}
          onClick={() => onIgnore([...selected], note.trim())}
          title={t("cash.unlinked.ignoreTitle")}
        >
          <Ban size={15} />
          {t("cash.unlinked.ignore")}
        </button>
      </div>
    </CashDialog>
  );
}
