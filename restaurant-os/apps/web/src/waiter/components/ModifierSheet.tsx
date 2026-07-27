import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, Product, ProductModifierGroup } from "../../lib/api";
import { Modal } from "../../ui/components";
import { money } from "../waiter-data";

export type ChosenModifier = { modifierId: string; quantity: number };

type Props = {
  product: Product;
  groups: ProductModifierGroup[];
  busy?: boolean;
  onClose: () => void;
  onConfirm: (modifiers: ChosenModifier[], notes?: string) => void;
};

export function ModifierSheet({
  product,
  groups,
  busy,
  onClose,
  onConfirm,
}: Props) {
  const { t } = useTranslation();
  // selecao por grupo: groupId -> modifierIds[]
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [notes, setNotes] = useState("");

  const toggle = (groupId: string, modifierId: string, maxSelected: number) => {
    setSelected((prev) => {
      const current = prev[groupId] ?? [];
      if (maxSelected <= 1) {
        return { ...prev, [groupId]: [modifierId] };
      }
      if (current.includes(modifierId)) {
        return {
          ...prev,
          [groupId]: current.filter((id) => id !== modifierId),
        };
      }
      if (current.length >= maxSelected) return prev;
      return { ...prev, [groupId]: [...current, modifierId] };
    });
  };

  const { valid, extraCents } = useMemo(() => {
    let ok = true;
    let extra = 0;
    for (const pg of groups) {
      const g = pg.modifierGroup;
      const chosen = selected[g.id] ?? [];
      if (chosen.length < g.minSelected) ok = false;
      for (const id of chosen) {
        const m = g.modifiers.find((x) => x.id === id);
        if (m) extra += m.priceCents;
      }
    }
    return { valid: ok, extraCents: extra };
  }, [groups, selected]);

  const confirm = () => {
    const mods: ChosenModifier[] = [];
    for (const pg of groups) {
      for (const id of selected[pg.modifierGroup.id] ?? []) {
        mods.push({ modifierId: id, quantity: 1 });
      }
    }
    onConfirm(mods, notes.trim() || undefined);
  };

  return (
    <Modal
      title={product.name}
      subtitle={t("waiter.modifierSheet.subtitle")}
      size="md"
      onClose={onClose}
      className="wt-sheet wt-sheet-dialog"
      backdropClassName="wt-sheet-backdrop wt-sheet-backdrop-v2"
      bodyClassName="wt-sheet-body"
      footerClassName="wt-sheet-foot"
      footer={
        <button
          type="button"
          className="wt-btn wt-btn-primary"
          disabled={!valid || busy}
          onClick={confirm}
        >
          {busy
            ? t("waiter.modifierSheet.adding")
            : extraCents > 0
              ? t("waiter.modifierSheet.addWithPrice", {
                  price: money(extraCents),
                })
              : t("waiter.modifierSheet.add")}
        </button>
      }
    >
      {groups.map((pg) => {
        const g = pg.modifierGroup;
        const chosen = selected[g.id] ?? [];
        const single = g.maxSelected <= 1;
        return (
          <div key={g.id} className="wt-modgroup">
            <div className="wt-modgroup-head">
              <span>{g.name}</span>
              <small>
                {g.minSelected >= 1
                  ? t("waiter.modifierSheet.required")
                  : t("waiter.modifierSheet.upTo", { max: g.maxSelected })}
              </small>
            </div>
            <div className="wt-modopts">
              {g.modifiers
                .filter((modifier: Modifier) => modifier.isActive)
                .map((modifier) => {
                  const on = chosen.includes(modifier.id);
                  return (
                    <button
                      key={modifier.id}
                      type="button"
                      className={`wt-modopt ${on ? "is-on" : ""}`}
                      aria-pressed={on}
                      onClick={() => toggle(g.id, modifier.id, g.maxSelected)}
                    >
                      <span
                        className={`wt-modmark ${single ? "round" : ""}`}
                        aria-hidden="true"
                      >
                        {on && <Check size={14} />}
                      </span>
                      <span className="wt-modopt-name">{modifier.name}</span>
                      {modifier.priceCents > 0 && (
                        <span className="wt-modopt-price">
                          +{money(modifier.priceCents)}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>
          </div>
        );
      })}
      <label className="wt-modifier-notes">
        <span>{t("waiter.modifierSheet.notesLabel")}</span>
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder={t("waiter.modifierSheet.notesPlaceholder")}
          rows={3}
          maxLength={500}
        />
      </label>
    </Modal>
  );
}
