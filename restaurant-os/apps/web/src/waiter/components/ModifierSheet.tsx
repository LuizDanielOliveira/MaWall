import { Check, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Modifier, Product, ProductModifierGroup } from "../../lib/api";
import { money } from "../waiter-data";

export type ChosenModifier = { modifierId: string; quantity: number };

type Props = {
  product: Product;
  groups: ProductModifierGroup[];
  busy?: boolean;
  onClose: () => void;
  onConfirm: (modifiers: ChosenModifier[]) => void;
};

export function ModifierSheet({ product, groups, busy, onClose, onConfirm }: Props) {
  // seleção por grupo: groupId -> modifierIds[]
  const [selected, setSelected] = useState<Record<string, string[]>>({});

  const toggle = (groupId: string, modifierId: string, maxSelected: number) => {
    setSelected((prev) => {
      const current = prev[groupId] ?? [];
      if (maxSelected <= 1) {
        return { ...prev, [groupId]: [modifierId] };
      }
      if (current.includes(modifierId)) {
        return { ...prev, [groupId]: current.filter((id) => id !== modifierId) };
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
    onConfirm(mods);
  };

  return (
    <div className="wt-sheet-backdrop" onClick={onClose}>
      <div className="wt-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="wt-sheet-head">
          <strong>{product.name}</strong>
          <button className="wt-iconbtn" onClick={onClose} aria-label="Fechar">
            <X size={20} />
          </button>
        </div>

        <div className="wt-sheet-body">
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
                      ? "Obrigatório"
                      : `Até ${g.maxSelected}`}
                  </small>
                </div>
                <div className="wt-modopts">
                  {g.modifiers
                    .filter((m: Modifier) => m.isActive)
                    .map((m) => {
                      const on = chosen.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          className={`wt-modopt ${on ? "is-on" : ""}`}
                          onClick={() => toggle(g.id, m.id, g.maxSelected)}
                        >
                          <span className={`wt-modmark ${single ? "round" : ""}`}>
                            {on && <Check size={14} />}
                          </span>
                          <span className="wt-modopt-name">{m.name}</span>
                          {m.priceCents > 0 && (
                            <span className="wt-modopt-price">
                              +{money(m.priceCents)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="wt-sheet-foot">
          <button
            type="button"
            className="wt-btn wt-btn-primary"
            disabled={!valid || busy}
            onClick={confirm}
          >
            {busy
              ? "Adicionando..."
              : `Adicionar${extraCents > 0 ? ` · +${money(extraCents)}` : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}
