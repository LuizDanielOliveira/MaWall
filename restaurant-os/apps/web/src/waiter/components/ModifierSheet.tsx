import { Check } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, Product, ProductModifierGroup } from "../../lib/api";
// Do arquivo, nao do barril: pelo barril o garcom baixaria o shell-ui-kit inteiro.
import { Modal } from "../../ui/components/Modal";
import {
  activeOptionsOf,
  requiredMinimumOf,
  selectionSatisfiesGroups,
} from "../../lib/waiter-modifier-gate";
import { money } from "../waiter-data";

export type ChosenModifier = { modifierId: string; quantity: number };

type Props = {
  product: Product;
  groups: ProductModifierGroup[];
  busy?: boolean;
  /** Falha do lancamento. Vive AQUI porque o toast da pagina fica sob o modal. */
  error?: string | null;
  onClose: () => void;
  onConfirm: (modifiers: ChosenModifier[], notes?: string) => void;
};

export function ModifierSheet({
  product,
  groups,
  busy,
  error,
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

  /**
   * A validade usa a FORMULA DO SERVIDOR, nao `minSelected` cru.
   *
   * Lendo so o minimo declarado, um grupo com `isRequired: true` e
   * `minSelected: 0` habilitava "Adicionar" com zero escolhas — e o servidor
   * recusava com 400, porque a validacao canonica le `Math.max(1, minSelected)`
   * quando o grupo e obrigatorio. Erro depois do toque, com o cliente na
   * frente. A mesma leitura tambem impede o espelho oposto (folha exigindo o
   * que o servidor nao exige).
   */
  const { valid, extraCents } = useMemo(() => {
    let extra = 0;
    for (const pg of groups) {
      const g = pg.modifierGroup;
      for (const id of selected[g.id] ?? []) {
        const m = g.modifiers.find((x) => x.id === id);
        if (m) extra += m.priceCents;
      }
    }
    return {
      valid: selectionSatisfiesGroups(groups, selected),
      extraCents: extra,
    };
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
        <>
          {error && (
            <p className="wt-sheet-error" role="alert">
              {error}
            </p>
          )}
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
        </>
      }
    >
      {groups.map((pg) => {
        const g = pg.modifierGroup;
        const chosen = selected[g.id] ?? [];
        const single = g.maxSelected <= 1;
        const options = activeOptionsOf(g) as Modifier[];
        // Defesa em profundidade: a porta de entrada ja recusa abrir a folha
        // para grupo exigente sem opcao, mas `staleTime` de 5 minutos deixa um
        // grupo esvaziar com a folha em cache. Sem esta linha o garcom veria de
        // novo um titulo com zero botoes e nenhuma explicacao.
        const starved = requiredMinimumOf(g) > 0 && options.length === 0;
        return (
          <div key={g.id} className="wt-modgroup">
            <div className="wt-modgroup-head">
              <span>{g.name}</span>
              <small>
                {requiredMinimumOf(g) >= 1
                  ? t("waiter.modifierSheet.required")
                  : t("waiter.modifierSheet.upTo", { max: g.maxSelected })}
              </small>
            </div>
            {starved && (
              <p className="wt-sheet-error" role="alert">
                {t("waiter.modifierSheet.groupEmpty", { name: g.name })}
              </p>
            )}
            <div className="wt-modopts">
              {options.map((modifier) => {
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
