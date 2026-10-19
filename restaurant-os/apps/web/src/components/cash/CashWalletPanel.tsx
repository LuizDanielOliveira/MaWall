import "./substrate.css";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDownToLine, Banknote, Loader2, Wallet } from "lucide-react";
import type { CashWalletOverview } from "../../lib/api";
import {
  formatCashMoney,
  formatCashDate,
  paymentMethodLabel,
} from "./cash.utils";

/**
 * A CARTEIRA na tela de Caixa.
 *
 * So aparece quando tem conteudo — um painel de saldo zero todo dia treina o
 * olho a ignora-lo, e no dia em que houver dinheiro ali ninguem vai reparar.
 *
 * Duas saidas, exatamente as do backend:
 *   LEVAR PARA O CAIXA — so com caixa aberto. O dinheiro entra na conferencia
 *   de gaveta daquele caixa, que e onde ele deveria ter estado desde o comeco.
 *   RETIRAR — o dinheiro saiu por outra porta (cofre, banco, dono levou). Exige
 *   justificativa, porque uma retirada sem motivo e indistinguivel de um desvio
 *   quando alguem for conferir seis meses depois.
 */
export function CashWalletPanel({
  wallet,
  busy,
  canManage,
  canRemoveCash,
  hasOpenRegister,
  onSettle,
  onWithdraw,
}: {
  wallet: CashWalletOverview;
  busy: boolean;
  canManage: boolean;
  /**
   * `cash_register.withdraw` — separada de `canManage` desde a segregacao de
   * funcao no caixa: LEVAR PARA O CAIXA e conferencia, RETIRAR e dinheiro
   * saindo. A API recusa a retirada sem esta chave; esconder o botao evita
   * oferecer uma porta que responde 403.
   */
  canRemoveCash: boolean;
  hasOpenRegister: boolean;
  onSettle: () => void;
  onWithdraw: (entryIds: string[], note: string) => void;
}) {
  const { t } = useTranslation();
  const [withdrawing, setWithdrawing] = useState(false);
  const [note, setNote] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const held = useMemo(
    () => wallet.entries.filter((entry) => entry.status === "HELD" && entry.method !== "PENDING"),
    [wallet.entries],
  );
  const recentResolved = useMemo(
    () => wallet.entries.filter((entry) => entry.status !== "HELD").slice(0, 5),
    [wallet.entries],
  );

  // Sem saldo e sem historico recente, a carteira nao tem o que dizer.
  if (held.length === 0 && recentResolved.length === 0) return null;

  const selectedHeld = held.filter((entry) => selected.has(entry.id));
  const selectedTotal = selectedHeld
    .reduce((total, entry) => total + entry.amountCents, 0);
  const canWithdraw = selectedHeld.length > 0 && note.trim().length >= 3 && !busy;

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <section className="cash-wallet" aria-labelledby="cash-wallet-title">
      <header className="cash-wallet-head">
        <div className="cash-wallet-title">
          <Wallet size={18} />
          <div>
            <strong id="cash-wallet-title">{t("cash.wallet.title")}</strong>
            <span>{t("cash.wallet.subtitle")}</span>
          </div>
        </div>
        <div className="cash-wallet-balance">
          <span>{t("cash.wallet.balance")}</span>
          <strong>{formatCashMoney(wallet.balanceCents)}</strong>
          <em>{t("cash.wallet.heldCount", { count: wallet.heldCount })}</em>
        </div>
      </header>

      {wallet.byMethod.length > 0 && (
        <ul className="cash-wallet-methods">
          {wallet.byMethod.map((row) => (
            <li key={row.method}>
              <span>{paymentMethodLabel(t, row.method)}</span>
              <strong>{formatCashMoney(row.amountCents)}</strong>
            </li>
          ))}
        </ul>
      )}

      {held.length > 0 && (
        <div className="cash-wallet-list">
          {held.map((entry) => (
            <label key={entry.id} className="cash-wallet-row">
              {canManage && (
                <input
                  type="checkbox"
                  checked={selected.has(entry.id)}
                  onChange={() => toggle(entry.id)}
                  aria-label={t("cash.wallet.selectEntry", {
                    amount: formatCashMoney(entry.amountCents),
                  })}
                />
              )}
              <div className="cash-wallet-info">
                <strong>
                  {entry.tableCode
                    ? t("cash.unlinked.table", { code: entry.tableCode })
                    : t("cash.unlinked.billFallback")}{" "}
                  · {paymentMethodLabel(t, entry.method)}
                </strong>
                <span>
                  {formatCashDate(t, entry.createdAt)}
                  {entry.createdByName ? ` · ${entry.createdByName}` : ""}
                </span>
                <em>{entry.reason}</em>
              </div>
              <strong className="cash-wallet-value">
                {formatCashMoney(entry.amountCents)}
              </strong>
            </label>
          ))}
        </div>
      )}

      {canManage && held.length > 0 && (
        <footer className="cash-wallet-actions">
          <button
            type="button"
            className="is-primary"
            disabled={!hasOpenRegister || busy}
            onClick={onSettle}
            title={
              hasOpenRegister
                ? t("cash.wallet.settleHint")
                : t("cash.wallet.settleNeedsOpen")
            }
          >
            {busy ? (
              <Loader2 size={15} className="ndl-spin" />
            ) : (
              <Banknote size={15} />
            )}
            {t("cash.wallet.settle")}
          </button>
          {canRemoveCash && (
            <button
              type="button"
              className="cash-wallet-withdraw-toggle"
              onClick={() => setWithdrawing((open) => !open)}
              aria-expanded={withdrawing}
            >
              <ArrowDownToLine size={15} />
              {t("cash.wallet.withdraw")}
            </button>
          )}
          {!hasOpenRegister && (
            <span className="cash-wallet-note">
              {t("cash.wallet.settleNeedsOpen")}
            </span>
          )}
        </footer>
      )}

      {canRemoveCash && withdrawing && (
        <div className="cash-wallet-withdraw">
          <p>
            {t("cash.wallet.withdrawSelected", {
              count: selectedHeld.length,
              amount: formatCashMoney(selectedTotal),
            })}
          </p>
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("cash.wallet.withdrawPlaceholder")}
            aria-label={t("cash.wallet.withdrawPlaceholder")}
          />
          <button
            type="button"
            disabled={!canWithdraw}
            onClick={() => {
              onWithdraw(selectedHeld.map((entry) => entry.id), note.trim());
              setSelected(new Set());
              setNote("");
              setWithdrawing(false);
            }}
          >
            {t("cash.wallet.withdrawConfirm")}
          </button>
        </div>
      )}

      {recentResolved.length > 0 && (
        <details className="cash-wallet-history">
          <summary>{t("cash.wallet.historyTitle")}</summary>
          <ul>
            {recentResolved.map((entry) => (
              <li key={entry.id}>
                <span>
                  {entry.status === "SETTLED"
                    ? t("cash.wallet.historySettled", {
                        at: formatCashDate(
                          t,
                          entry.settledAt ?? entry.createdAt,
                        ),
                        by: entry.settledByName ?? "—",
                      })
                    : t("cash.wallet.historyWithdrawn", {
                        at: formatCashDate(
                          t,
                          entry.withdrawnAt ?? entry.createdAt,
                        ),
                        by: entry.withdrawnByName ?? "—",
                        note: entry.withdrawNote ?? "—",
                      })}
                </span>
                <strong>{formatCashMoney(entry.amountCents)}</strong>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
