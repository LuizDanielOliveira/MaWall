import "./substrate.css";
import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../lib/api";
import { formatMenuMoney } from "../menu/menu.utils";
import type { ModifierSelection } from "./modifiers.types";
import { getModifierSelectionError } from "./modifiers.utils";

export function ModifierSelector({
  groups,
  selections,
  touched,
  onChange,
}: {
  groups: ModifierGroup[];
  selections: ModifierSelection[];
  touched: boolean;
  onChange: (selections: ModifierSelection[]) => void;
}) {
  const { t } = useTranslation();

  function select(group: ModifierGroup, modifierId: string, checked: boolean) {
    const withoutGroup =
      group.maxSelected === 1
        ? selections.filter(
            (selection) =>
              !group.modifiers.some(
                (modifier) => modifier.id === selection.modifierId,
              ),
          )
        : selections;

    if (checked) {
      onChange([...withoutGroup, { modifierId, quantity: 1 }]);
    } else {
      onChange(
        selections.filter((selection) => selection.modifierId !== modifierId),
      );
    }
  }

  return (
    <div className="modifier-selector">
      {groups.map((group) => {
        const error = getModifierSelectionError(group, selections);
        return (
          <fieldset
            key={group.id}
            className={
              touched && error
                ? "modifier-choice is-invalid"
                : "modifier-choice"
            }
          >
            <legend>
              <span>
                <strong>{group.name}</strong>
                {group.isRequired && <b>{t("modifiers.selector.required")}</b>}
              </span>
              <small>
                {group.maxSelected === 1
                  ? t("modifiers.selector.chooseOne")
                  : t("modifiers.selector.upTo", {
                      count: group.maxSelected,
                    })}
              </small>
            </legend>

            <div>
              {group.modifiers
                .filter((modifier) => modifier.isActive)
                .map((modifier) => {
                  const checked = selections.some(
                    (selection) => selection.modifierId === modifier.id,
                  );
                  return (
                    <label
                      key={modifier.id}
                      className={checked ? "is-selected" : ""}
                    >
                      <input
                        type={group.maxSelected === 1 ? "radio" : "checkbox"}
                        name={`modifier-${group.id}`}
                        checked={checked}
                        onChange={(event) =>
                          select(group, modifier.id, event.target.checked)
                        }
                      />
                      <span>{modifier.name}</span>
                      <strong>
                        {modifier.priceCents > 0
                          ? `+ ${formatMenuMoney(modifier.priceCents)}`
                          : t("modifiers.selector.included")}
                      </strong>
                    </label>
                  );
                })}
            </div>

            {touched && error && <p>{error}</p>}
          </fieldset>
        );
      })}
    </div>
  );
}
