import { Ban, CheckCheck, Link2, Link2Off } from "lucide-react";
import { useMemo, useState } from "react";
import type { UnlinkedPaymentRecord } from "../../lib/api";
import { CashDialog } from "./CashDialogs";
import { formatCashDate, formatCashMoney, paymentMethodLabel } from "./cash.utils";

type RegisterOption = { id: string; name: string; status: string };

export function UnlinkedPaymentsDialog({
  records,
  registers,
  busy,
  onLink,
  onReviewOutside,
  onIgnore,
  onClose,
}: {
  records: UnlinkedPaymentRecord[];
  registers: RegisterOption[];
  busy: boolean;
  onLink: (cashRegisterId: string, paymentIds: string[]) => void;
  onReviewOutside: (paymentIds: string[]) => void;
  onIgnore: (paymentIds: string[], note: string) => void;
  onClose: () => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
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

  return (
    <CashDialog
      title="Revisar pagamentos sem caixa"
      subtitle={`${records.length} pagamento(s) · ${formatCashMoney(total)} fora de conferência`}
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
          <span>Selecionar todos</span>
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
                {record.tableCode ? `Mesa ${record.tableCode}` : "Conta"} ·{" "}
                {paymentMethodLabel[record.method]}
              </strong>
              <span>
                {formatCashDate(record.createdAt)}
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
          Vincular ao caixa
          <select
            value={target}
            onChange={(event) => setTarget(event.target.value)}
          >
            {registers.length === 0 && <option value="">Nenhum caixa</option>}
            {registers.map((register) => (
              <option key={register.id} value={register.id}>
                {register.name}
                {register.status === "OPEN" ? " (aberto)" : " (fechado)"}
              </option>
            ))}
          </select>
        </label>
        <div className="cash-unlinked-actions">
          <span className="cash-unlinked-selected">
            {selected.size} selecionado(s) · {formatCashMoney(totalSelected)}
          </span>
          <button
            type="button"
            className="cash-unlinked-outside"
            disabled={!hasSelection}
            onClick={() => onReviewOutside([...selected])}
            title="Confirma que estes pagamentos foram recebidos fora de uma gaveta de caixa"
          >
            <CheckCheck size={16} />
            Conferido fora do caixa
          </button>
          <button
            type="button"
            className="is-primary"
            disabled={!canLink}
            onClick={() => onLink(target, [...selected])}
          >
            <Link2 size={16} />
            {busy ? "Vinculando…" : "Vincular ao caixa"}
          </button>
        </div>
      </footer>

      <div className="cash-unlinked-ignore">
        <input
          value={note}
          placeholder="Justificativa para ignorar (ex.: pagamento de teste)"
          onChange={(event) => setNote(event.target.value)}
        />
        <button
          type="button"
          className="cash-unlinked-ignore-btn"
          disabled={!canIgnore}
          onClick={() => onIgnore([...selected], note.trim())}
          title="Marca como ignorado, com justificativa (sai da pendência)"
        >
          <Ban size={15} />
          Ignorar
        </button>
      </div>
    </CashDialog>
  );
}
