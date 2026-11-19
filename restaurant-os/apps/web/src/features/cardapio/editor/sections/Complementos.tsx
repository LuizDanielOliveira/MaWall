import { ChevronDown, ChevronUp, Info, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../../../lib/api";
import type { ProductEditor } from "../../hooks/use-product-editor";
import { linkGroups, moveGroup, unlinkGroup, type HalvesCheck } from "../../model/grupos";
import { Switch } from "../../ui/Switch";

/*
 * COMPLEMENTOS E SABORES: os grupos que o cliente escolhe ao pedir, na ordem
 * da loja (subir, descer, desligar), ligar um grupo que ja existe, e a chave
 * do meio a meio com a guarda (sem o grupo de metades pronto, a chave nao
 * liga e diz o porque). Tudo vai junto no Salvar do produto.
 * Comentario sem acento (catraca de i18n).
 */
export function Complementos({
  id,
  editor,
  groups,
  available,
  halves,
  disabled,
  onEditGroup,
}: {
  id: string;
  editor: ProductEditor;
  /** Os grupos ligados agora, na ordem (objetos). */
  groups: readonly ModifierGroup[];
  /** Os grupos que ainda podem ser ligados. */
  available: readonly ModifierGroup[];
  halves: HalvesCheck;
  disabled: boolean;
  /** "Editar grupo" leva ao grupo aberto em Complementos (onda 8). */
  onEditGroup?: (groupId: string) => void;
}) {
  const { t } = useTranslation();
  const [linking, setLinking] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const ids = editor.groups;
  const on = editor.draft.builderKind === "HALF_AND_HALF";
  const rules = (group: ModifierGroup) => {
    const role = t(`cardapio.editor.comp.role.${group.builderRole ?? "STANDARD"}`);
    const options = t("cardapio.editor.comp.options", { count: group.modifiers.length });
    const required = t(group.isRequired ? "cardapio.editor.comp.required" : "cardapio.editor.comp.notRequired");
    const pick =
      group.minSelected === group.maxSelected
        ? t("cardapio.editor.comp.pickExact", { count: group.maxSelected })
        : t("cardapio.editor.comp.pickRange", { min: group.minSelected, max: group.maxSelected });
    return [role, options, required, pick];
  };

  return (
    <section className="cdp-card cdp-sec" id={id} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{t("cardapio.editor.sec.comp")}</h3>
      <p className="cdp-sec-lead">{t("cardapio.editor.comp.lead")}</p>
      {groups.length ? (
        <div className="cdp-lines">
          {groups.map((group, index) => (
            <div key={group.id} className="cdp-line-row">
              <span className="cdp-ord">
                <button
                  type="button"
                  className="cdp-btn is-icon"
                  aria-label={t("cardapio.editor.comp.up", { name: group.name })}
                  disabled={disabled || index === 0}
                  onClick={() => editor.setGroups(moveGroup(ids, index, -1))}
                >
                  <ChevronUp aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="cdp-btn is-icon"
                  aria-label={t("cardapio.editor.comp.down", { name: group.name })}
                  disabled={disabled || index === groups.length - 1}
                  onClick={() => editor.setGroups(moveGroup(ids, index, 1))}
                >
                  <ChevronDown aria-hidden="true" />
                </button>
              </span>
              <div className="cdp-grow">
                <b>{group.name}</b>
                <small className="cdp-sub">
                  {rules(group).map((part) => (
                    <span key={part}>{part}</span>
                  ))}
                </small>
                {!group.isActive && <small className="is-warn">{t("cardapio.editor.comp.groupOff")}</small>}
              </div>
              {onEditGroup && (
                <button
                  type="button"
                  className="cdp-btn"
                  aria-label={t("cardapio.editor.comp.editGroupLabel", { name: group.name })}
                  onClick={() => onEditGroup(group.id)}
                >
                  {t("cardapio.editor.comp.editGroup")}
                </button>
              )}
              <button
                type="button"
                className="cdp-btn is-ghost"
                disabled={disabled}
                onClick={() => editor.setGroups(unlinkGroup(ids, group.id))}
              >
                {t("cardapio.editor.comp.unlink")}
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="cdp-muted">{t("cardapio.editor.comp.none")}</p>
      )}
      {linking ? (
        <div className="cdp-note cdp-linkbox">
          <b>{t("cardapio.editor.comp.pickTitle")}</b>
          {available.length ? (
            available.map((group) => (
              <label key={group.id} className="cdp-ckl">
                <input
                  type="checkbox"
                  checked={picked.has(group.id)}
                  onChange={(event) =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (event.target.checked) next.add(group.id);
                      else next.delete(group.id);
                      return next;
                    })
                  }
                />
                <span>
                  {group.name}
                  <small>{t("cardapio.editor.comp.options", { count: group.modifiers.length })}</small>
                </span>
              </label>
            ))
          ) : (
            <span>{t("cardapio.editor.comp.allLinked")}</span>
          )}
          <div className="cdp-linkbox-f">
            <button
              type="button"
              className="cdp-btn is-pri"
              disabled={disabled || !picked.size}
              onClick={() => {
                editor.setGroups(linkGroups(ids, available.filter((group) => picked.has(group.id)).map((group) => group.id)));
                setPicked(new Set());
                setLinking(false);
              }}
            >
              {t("cardapio.editor.comp.linkPicked")}
            </button>
            <button type="button" className="cdp-btn" onClick={() => setLinking(false)}>
              {t("cardapio.editor.comp.close")}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button type="button" className="cdp-btn" disabled={disabled} onClick={() => setLinking(true)}>
            <Plus aria-hidden="true" />
            {t("cardapio.editor.comp.link")}
          </button>
        </div>
      )}
      <div className="cdp-line-row is-top">
        <div className="cdp-grow">
          <b>{t("cardapio.editor.comp.halves")}</b>
          <small>{t("cardapio.editor.comp.halvesHint")}</small>
        </div>
        <Switch
          checked={on}
          text={t(on ? "cardapio.editor.comp.halvesOn" : "cardapio.editor.comp.halvesOff")}
          label={t("cardapio.editor.comp.halves")}
          disabled={disabled || (!on && !halves.ready)}
          onChange={(next) => editor.set("builderKind", next ? "HALF_AND_HALF" : "NONE")}
        />
      </div>
      {!on && !halves.ready && (
        <div className="cdp-note">
          <Info aria-hidden="true" />
          <span>{t("cardapio.editor.comp.halvesNeed")}</span>
        </div>
      )}
      {on && !halves.canSave && (
        <div className="cdp-note is-warn" role="alert">
          <Info aria-hidden="true" />
          <span>{t("cardapio.editor.comp.halvesBroken")}</span>
        </div>
      )}
    </section>
  );
}
