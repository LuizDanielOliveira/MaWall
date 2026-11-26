import { Info, Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category, ProductType } from "../../../../lib/api";
import type { ProductEditor } from "../../hooks/use-product-editor";
import { formatMoney } from "../../model/dinheiro";
import { addTag, MAX_TAG_LENGTH, MAX_TAGS } from "../../model/product-payload";
import { MoneyField } from "../../ui/MoneyField";
import { Seg } from "../../ui/Seg";

/*
 * O ESSENCIAL: nome, descricao, preco (ou o aviso de que o preco vem do
 * sabor), categoria, tipo, SKU e as etiquetas que o cliente ve (ate 3).
 * Comentario sem acento (catraca de i18n).
 */

const TYPES: readonly ProductType[] = ["SIMPLE", "COMBO", "SERVICE"];

export function Essencial({
  id,
  editor,
  categories,
  fromPrice,
  tagDraft,
  onTagDraft,
  disabled,
  storesText = null,
}: {
  id: string;
  editor: ProductEditor;
  categories: readonly Category[];
  fromPrice: number | null;
  tagDraft: string;
  onTagDraft: (value: string) => void;
  disabled: boolean;
  /** Em "todas as lojas": as lojas da categoria ao lado do nome (nomes se repetem entre lojas). */
  storesText?: ((category: Category) => string) | null;
}) {
  const { t } = useTranslation();
  const base = useId();
  const [priceKey, setPriceKey] = useState(0);
  const { draft, set } = editor;
  const fromFlavor = draft.priceCents === 0 && fromPrice !== null;
  const add = () => {
    set("tags", addTag(draft.tags, tagDraft));
    onTagDraft("");
  };

  return (
    <section className="cdp-card cdp-sec" id={id} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`}>{t("cardapio.editor.sec.ess")}</h3>
      <div className="cdp-fld">
        <label htmlFor={`${base}-name`}>{t("cardapio.editor.ess.name")}</label>
        <input
          id={`${base}-name`}
          data-field="name"
          value={draft.name}
          maxLength={120}
          disabled={disabled}
          placeholder={t("cardapio.editor.ess.namePlaceholder")}
          onChange={(event) => set("name", event.target.value)}
        />
      </div>
      <div className="cdp-fld">
        <label htmlFor={`${base}-desc`}>{t("cardapio.editor.ess.description")}</label>
        <textarea
          id={`${base}-desc`}
          value={draft.description}
          disabled={disabled}
          placeholder={t("cardapio.editor.ess.descriptionPlaceholder")}
          onChange={(event) => set("description", event.target.value)}
        />
      </div>
      <div className="cdp-g2">
        {fromFlavor ? (
          <div className="cdp-fld">
            <span className="cdp-lb">{t("cardapio.editor.ess.price")}</span>
            <div className="cdp-note">
              <Info aria-hidden="true" />
              <span>{t("cardapio.editor.ess.priceFromFlavor", { price: formatMoney(fromPrice ?? 0) })}</span>
            </div>
          </div>
        ) : (
          <div className="cdp-fld cdp-fld-money">
            <span className="cdp-lb">{t("cardapio.editor.ess.price")}</span>
            <MoneyField
              key={priceKey}
              value={draft.priceCents}
              label={t("cardapio.editor.ess.price")}
              error={null}
              disabled={disabled}
              onInvalid={(bad) => editor.setMoneyInvalid("priceCents", bad)}
              onCommit={async (cents) => {
                set("priceCents", cents);
                setPriceKey((value) => value + 1);
                return true;
              }}
            />
            {draft.priceCents === 0 && (
              <div className="cdp-note is-warn" role="status">
                <Info aria-hidden="true" />
                <span>{t("cardapio.editor.ess.priceZero", { price: formatMoney(0) })}</span>
              </div>
            )}
          </div>
        )}
        <div className="cdp-fld">
          <label htmlFor={`${base}-cat`}>{t("cardapio.editor.ess.category")}</label>
          <select
            id={`${base}-cat`}
            data-field="categoryId"
            value={draft.categoryId}
            disabled={disabled}
            onChange={(event) => set("categoryId", event.target.value)}
          >
            <option value="">{t("cardapio.editor.ess.noCategory")}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {[category.name, storesText?.(category), category.isActive ? null : t("cardapio.editor.ess.categoryOffSuffix")]
                  .filter(Boolean)
                  .join(" · ")}
              </option>
            ))}
          </select>
          <small>{t("cardapio.editor.ess.categoryHint")}</small>
        </div>
      </div>
      <div className="cdp-g2">
        <div className="cdp-fld">
          <span className="cdp-lb">{t("cardapio.editor.ess.type")}</span>
          <Seg<ProductType>
            label={t("cardapio.editor.ess.type")}
            value={draft.type}
            onChange={(type) => set("type", type)}
            options={TYPES.map((type) => ({ value: type, label: t(`cardapio.editor.ess.types.${type}`) }))}
          />
        </div>
        <div className="cdp-fld">
          <label htmlFor={`${base}-sku`}>{t("cardapio.editor.ess.sku")}</label>
          <input
            id={`${base}-sku`}
            value={draft.sku}
            disabled={disabled}
            placeholder={t("cardapio.editor.ess.skuPlaceholder")}
            onChange={(event) => set("sku", event.target.value)}
          />
        </div>
      </div>
      <div className="cdp-fld">
        <span className="cdp-lb">{t("cardapio.editor.ess.tags", { count: MAX_TAGS })}</span>
        <div className="cdp-tags">
          {draft.tags.map((tag) => (
            <span key={tag} className="cdp-tag">
              {tag}
              <button
                type="button"
                className="cdp-tx"
                aria-label={t("cardapio.editor.ess.tagRemove", { name: tag })}
                disabled={disabled}
                onClick={() => set("tags", draft.tags.filter((item) => item !== tag))}
              >
                <X aria-hidden="true" />
              </button>
            </span>
          ))}
          {draft.tags.length < MAX_TAGS && (
            <>
              <input
                className="cdp-inp cdp-taginp"
                data-field="tag"
                value={tagDraft}
                maxLength={MAX_TAG_LENGTH}
                disabled={disabled}
                placeholder={t("cardapio.editor.ess.tagPlaceholder")}
                aria-label={t("cardapio.editor.ess.tagLabel")}
                onChange={(event) => onTagDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    add();
                  }
                }}
              />
              <button type="button" className="cdp-btn" disabled={disabled || !tagDraft.trim()} onClick={add}>
                <Plus aria-hidden="true" />
                {t("cardapio.editor.ess.tagAdd")}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
