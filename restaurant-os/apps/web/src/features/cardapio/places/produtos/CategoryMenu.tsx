import { Check, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category, Product } from "../../../../lib/api";
import { sortCategories } from "../../model/agrupar";
import { Popover } from "../../ui/Popover";

/*
 * QUAL CATEGORIA MOSTRAR: um botao com a categoria escolhida e o menu com
 * todas, com a contagem de produtos. Em "todas as lojas", as categorias vem
 * separadas pelas lojas onde vendem.
 * Comentario sem acento (catraca de i18n).
 */
export function CategoryMenu({
  categories,
  products,
  value,
  tones,
  storesText,
  onChange,
}: {
  categories: readonly Category[];
  products: readonly Product[];
  value: string | null;
  tones: ReadonlyMap<string, number>;
  /** O texto das lojas de uma categoria; `null` quando a tela ja esta numa loja so. */
  storesText: ((category: Category) => string) | null;
  onChange: (categoryId: string | null) => void;
}) {
  const { t } = useTranslation();
  const button = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const ordered = sortCategories(categories);
  const current = ordered.find((category) => category.id === value) ?? null;
  const countOf = (id: string | null) =>
    id === null ? products.length : products.filter((product) => product.categoryId === id).length;

  const sections: { title: string | null; items: Category[] }[] = [];
  if (storesText) {
    for (const category of ordered) {
      const title = storesText(category);
      const section = sections.find((entry) => entry.title === title);
      if (section) section.items.push(category);
      else sections.push({ title, items: [category] });
    }
  } else sections.push({ title: null, items: ordered });

  const choose = (id: string | null) => {
    setOpen(false);
    onChange(id);
    button.current?.focus();
  };
  const item = (id: string | null, label: string, tone: number | null) => (
    <button
      key={id ?? "all"}
      type="button"
      role="menuitemradio"
      aria-checked={value === id}
      onClick={() => choose(id)}
    >
      {tone !== null && <i className={`cdp-cdot cdp-tone-${tone}`} aria-hidden="true" />}
      <span>{label}</span>
      {value === id && <Check aria-hidden="true" />}
      <small>{countOf(id)}</small>
    </button>
  );

  return (
    <>
      <button
        ref={button}
        type="button"
        className="cdp-btn cdp-catbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((state) => !state)}
      >
        {current && <i className={`cdp-cdot cdp-tone-${tones.get(current.id) ?? 0}`} aria-hidden="true" />}
        <span>{current?.name ?? t("cardapio.produtos.allCategories")}</span>
        <ChevronDown aria-hidden="true" />
      </button>
      {open && (
        <Popover anchor={button.current} title={t("cardapio.produtos.whichCategory")} onClose={() => setOpen(false)}>
          {item(null, t("cardapio.produtos.allCategories"), null)}
          {sections.map((section) => (
            <div key={section.title ?? "all"} role="group" aria-label={section.title ?? undefined}>
              {section.title && <h6 className="is-sub">{section.title}</h6>}
              {section.items.map((category) => item(category.id, category.name, tones.get(category.id) ?? 0))}
            </div>
          ))}
        </Popover>
      )}
    </>
  );
}
