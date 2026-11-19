import { useTranslation } from "react-i18next";
import type { ModifierGroup } from "../../../lib/api";
import { formatMoney } from "../model/dinheiro";
import type { ProductDraft } from "../model/product-payload";

/*
 * O CELULAR DO CLIENTE, ao vivo: capa, etiquetas, nome, descricao, preco (ou
 * "a partir de" o menor sabor), os grupos que o cliente escolhe e o botao da
 * sacola no estado certo (vendendo, esgotado, fora da loja). So leitura.
 * Comentario sem acento (catraca de i18n).
 */
export function PhonePreview({
  draft,
  storeName,
  fromPrice,
  groups,
}: {
  draft: ProductDraft;
  storeName: string;
  fromPrice: number | null;
  groups: readonly ModifierGroup[];
}) {
  const { t } = useTranslation();
  const selling = draft.isActive && draft.isAvailable;
  const price =
    draft.priceCents > 0
      ? formatMoney(draft.priceCents)
      : fromPrice
        ? t("cardapio.editor.phone.from", { price: formatMoney(fromPrice) })
        : formatMoney(0);
  return (
    <div className="cdp-phone" aria-hidden="true">
      <div className="cdp-ph-top">
        <b>{storeName}</b>
        <small>{t("cardapio.editor.phone.open")}</small>
      </div>
      <div className="cdp-ph-list">
        {draft.imageUrl.trim() ? (
          <img className="cdp-ph-hero" src={draft.imageUrl} alt="" />
        ) : (
          <div className="cdp-ph-hero is-empty">{t("cardapio.editor.phone.noPhoto")}</div>
        )}
        <div className="cdp-ph-in">
          {draft.tags.length > 0 && (
            <div className="cdp-ph-tags">
              {draft.tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          )}
          <h4>{draft.name.trim() || t("cardapio.editor.phone.namePlaceholder")}</h4>
          <p>{draft.description.trim() || <i>{t("cardapio.editor.phone.noDescription")}</i>}</p>
          <div className="cdp-ph-price">{price}</div>
          {groups.map((group) => {
            const options = group.modifiers.filter((option) => option.isActive);
            const flavor = draft.priceCents === 0 && group.isRequired && options.every((option) => option.priceCents > 0);
            const title =
              group.builderRole === "HALVES" && draft.builderKind === "HALF_AND_HALF"
                ? t("cardapio.editor.phone.pickHalves")
                : flavor && group.maxSelected === 1
                  ? t("cardapio.editor.phone.pickOne")
                  : group.name;
            return (
              <div key={group.id} className="cdp-ph-grp">
                <div className="cdp-ph-gh">
                  <span>{title}</span>
                  {group.isRequired && <i>{t("cardapio.editor.phone.required")}</i>}
                </div>
                {options.slice(0, 3).map((option) => (
                  <div key={option.id} className="cdp-ph-o">
                    <span>{option.name}</span>
                    <span>
                      {flavor ? formatMoney(option.priceCents) : option.priceCents ? `+ ${formatMoney(option.priceCents)}` : ""}
                    </span>
                  </div>
                ))}
                {options.length > 3 && (
                  <div className="cdp-ph-o is-more">
                    <span>{t("cardapio.editor.phone.more", { count: options.length - 3 })}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className={`cdp-ph-cta${selling ? "" : " is-off"}`}>
        {t(selling ? "cardapio.editor.phone.add" : draft.isActive ? "cardapio.editor.phone.soldOut" : "cardapio.editor.phone.hidden")}
      </div>
    </div>
  );
}
