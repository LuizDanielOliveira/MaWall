import { SplitSquareHorizontal } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BillItem, BillSplit } from "../../lib/api";
import { formatMoney } from "./billing.utils";

export type BillSplitRequest =
  | {
      mode: "EQUAL" | "BY_SEAT";
      count: number;
      names?: string[];
    }
  | {
      mode: "BY_ITEM";
      groups: Array<{
        name?: string;
        items: Array<{ billItemId: string; quantity: number }>;
      }>;
    };

type SplitMode = BillSplitRequest["mode"];

export function BillSplitPanel({
  items,
  splits,
  disabled,
  busy,
  selectedId,
  onSelect,
  onCreate,
}: {
  items: BillItem[];
  splits: BillSplit[];
  disabled: boolean;
  busy: boolean;
  selectedId: string | null;
  onSelect: (splitId: string | null) => void;
  onCreate: (input: BillSplitRequest) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<SplitMode>("EQUAL");
  const [count, setCount] = useState(2);
  const [namesText, setNamesText] = useState("");
  const itemSignature = items
    .map((item) => `${item.id}:${item.quantity}`)
    .join("|");
  const allocationKey = `${count}:${itemSignature}`;
  const [editedAllocation, setEditedAllocation] = useState<{
    key: string;
    values: Record<string, number[]>;
  }>({ key: "", values: {} });
  const allocations =
    editedAllocation.key === allocationKey
      ? editedAllocation.values
      : distributeItemUnits(items, count);
  const names = namesText
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  const groupQuantities = Array.from({ length: count }, (_, groupIndex) =>
    items.reduce(
      (total, item) => total + (allocations[item.id]?.[groupIndex] ?? 0),
      0,
    ),
  );
  const allocationComplete =
    items.length > 0 &&
    items.every(
      (item) =>
        (allocations[item.id] ?? []).reduce(
          (total, quantity) => total + quantity,
          0,
        ) === item.quantity,
    ) &&
    groupQuantities.every((quantity) => quantity > 0);
  const itemGridColumns = `minmax(10rem, 2fr) repeat(${count}, minmax(4rem, 0.7fr)) minmax(5rem, 0.8fr)`;
  const hasPaidPart = useMemo(
    () =>
      splits.some((split) =>
        split.payments?.some(
          (payment) =>
            payment.amountCents -
              (payment.reversals ?? []).reduce(
                (sum, reversal) => sum + reversal.amountCents,
                0,
              ) >
            0,
        ),
      ),
    [splits],
  );

  useEffect(() => {
    if (selectedId && !splits.some((split) => split.id === selectedId)) {
      onSelect(null);
      return;
    }
    if (!selectedId && splits.length > 0) {
      onSelect(splits.find((split) => !split.isPaid)?.id ?? null);
    }
  }, [onSelect, selectedId, splits]);

  function updateAllocation(
    billItemId: string,
    groupIndex: number,
    rawQuantity: number,
  ) {
    const item = items.find((candidate) => candidate.id === billItemId);
    if (!item) return;
    const next = Object.fromEntries(
      items.map((candidate) => [
        candidate.id,
        [...(allocations[candidate.id] ?? Array(count).fill(0))],
      ]),
    );
    next[billItemId][groupIndex] = Math.max(
      0,
      Math.min(item.quantity, Number.isFinite(rawQuantity) ? rawQuantity : 0),
    );
    setEditedAllocation({ key: allocationKey, values: next });
  }

  async function create() {
    let request: BillSplitRequest;
    if (mode === "BY_ITEM") {
      if (!allocationComplete) return;
      request = {
        mode,
        groups: Array.from({ length: count }, (_, groupIndex) => ({
          ...(names[groupIndex] ? { name: names[groupIndex] } : {}),
          items: items
            .map((item) => ({
              billItemId: item.id,
              quantity: allocations[item.id]?.[groupIndex] ?? 0,
            }))
            .filter((item) => item.quantity > 0),
        })),
      };
    } else {
      request = {
        mode,
        count,
        ...(names.length === count ? { names } : {}),
      };
    }
    const success = await onCreate(request);
    if (success) setNamesText("");
  }

  return (
    <section className="bill-split-panel">
      <header>
        <span>
          <SplitSquareHorizontal size={16} />
        </span>
        <div>
          <strong>{t("billing.split.title")}</strong>
          <small>{t("billing.split.hint")}</small>
        </div>
      </header>

      {splits.length > 0 && (
        <div className="bill-split-options" role="radiogroup">
          {splits.map((split) => {
            const paid = (split.payments ?? []).reduce(
              (sum, payment) =>
                sum +
                payment.amountCents -
                (payment.reversals ?? []).reduce(
                  (reversed, reversal) => reversed + reversal.amountCents,
                  0,
                ),
              0,
            );
            return (
              <label
                key={split.id}
                className={selectedId === split.id ? "is-selected" : ""}
              >
                <input
                  type="radio"
                  name="bill-payment-target"
                  checked={selectedId === split.id}
                  disabled={split.isPaid}
                  onChange={() => onSelect(split.id)}
                />
                <span>{split.name || t("billing.split.part")}</span>
                <strong>{formatMoney(split.totalCents - paid)}</strong>
                {split.isPaid && <em>{t("billing.split.paid")}</em>}
              </label>
            );
          })}
        </div>
      )}

      {!hasPaidPart && (
        <div className="bill-split-builder">
          <div className="bill-split-builder-controls">
            <select
              value={mode}
              disabled={disabled || busy}
              onChange={(event) => setMode(event.target.value as SplitMode)}
              aria-label={t("billing.split.mode")}
            >
              <option value="EQUAL">{t("billing.split.equal")}</option>
              <option value="BY_SEAT">{t("billing.split.bySeat")}</option>
              <option value="BY_ITEM">{t("billing.split.byItem")}</option>
            </select>
            <input
              type="number"
              min={2}
              max={20}
              value={count}
              disabled={disabled || busy}
              aria-label={t("billing.split.count")}
              onChange={(event) =>
                setCount(
                  Math.max(2, Math.min(20, Number(event.target.value) || 2)),
                )
              }
            />
            <input
              value={namesText}
              disabled={disabled || busy}
              placeholder={t("billing.split.names")}
              onChange={(event) => setNamesText(event.target.value)}
            />
            <button
              type="button"
              disabled={
                disabled || busy || (mode === "BY_ITEM" && !allocationComplete)
              }
              onClick={() => void create()}
            >
              {busy ? t("billing.split.splitting") : t("billing.split.apply")}
            </button>
          </div>

          {mode === "BY_ITEM" && (
            <div className="bill-split-item-allocation">
              <p>{t("billing.split.itemHint")}</p>
              <div className="bill-split-item-grid">
                <div
                  className="bill-split-item-grid-head"
                  style={{ gridTemplateColumns: itemGridColumns }}
                >
                  <strong>{t("billing.split.item")}</strong>
                  {Array.from({ length: count }, (_, groupIndex) => (
                    <strong key={groupIndex}>
                      {names[groupIndex] ||
                        t("billing.split.group", { index: groupIndex + 1 })}
                    </strong>
                  ))}
                  <strong>{t("billing.split.balance")}</strong>
                </div>
                {items.map((item) => {
                  const allocated = (allocations[item.id] ?? []).reduce(
                    (total, quantity) => total + quantity,
                    0,
                  );
                  const balance = item.quantity - allocated;
                  return (
                    <div
                      className="bill-split-item-grid-row"
                      key={item.id}
                      style={{ gridTemplateColumns: itemGridColumns }}
                    >
                      <span>
                        <strong>{item.nameSnapshot}</strong>
                        <small>
                          {t("billing.split.itemQuantity", {
                            quantity: item.quantity,
                          })}
                        </small>
                      </span>
                      {Array.from({ length: count }, (_, groupIndex) => (
                        <input
                          key={groupIndex}
                          type="number"
                          min={0}
                          max={item.quantity}
                          step={1}
                          value={allocations[item.id]?.[groupIndex] ?? 0}
                          disabled={disabled || busy}
                          aria-label={t("billing.split.itemAllocationAria", {
                            item: item.nameSnapshot,
                            group: groupIndex + 1,
                          })}
                          onChange={(event) =>
                            updateAllocation(
                              item.id,
                              groupIndex,
                              Number(event.target.value),
                            )
                          }
                        />
                      ))}
                      <strong
                        className={balance === 0 ? "is-balanced" : "is-invalid"}
                      >
                        {balance === 0
                          ? t("billing.split.allocated")
                          : t("billing.split.balanceQuantity", { balance })}
                      </strong>
                    </div>
                  );
                })}
              </div>
              {!allocationComplete && (
                <small className="bill-split-allocation-error" role="status">
                  {t("billing.split.allocationIncomplete")}
                </small>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function distributeItemUnits(items: BillItem[], groupCount: number) {
  const result: Record<string, number[]> = {};
  let cursor = 0;
  for (const item of items) {
    const base = Math.floor(item.quantity / groupCount);
    const allocation = Array(groupCount).fill(base) as number[];
    const remainder = item.quantity % groupCount;
    for (let offset = 0; offset < remainder; offset += 1) {
      allocation[(cursor + offset) % groupCount] += 1;
    }
    cursor = (cursor + item.quantity) % groupCount;
    result[item.id] = allocation;
  }
  return result;
}
