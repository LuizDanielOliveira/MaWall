import { CornerDownLeft, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../lib/api";
import { useSectionPortalTarget } from "../../../lib/section-portals";
import { useDialogLifecycle } from "../../../ui/dialog-lifecycle";
import type { CardapioData } from "../hooks/use-cardapio-data";
import { paletteItems, stepIndex, type PaletteCommand, type PaletteGroup, type PaletteItem } from "../model/busca";
import { formatMoney } from "../model/dinheiro";
import { PLACES } from "../model/lugares";
import { flavorFamilies } from "../model/sabores";
import { ProductPhoto } from "../places/produtos/ProductRow";
import "./cardapio-busca.css";

/*
 * A BUSCA UNIVERSAL (Ctrl K), pedaco proprio sob demanda: um campo e a lista
 * do que achar (fazer agora, acoes, produtos, sabores, categorias). Setas
 * escolhem, Enter roda, Esc fecha; o foco fica no campo (a lista marca a
 * escolha por `aria-activedescendant`) e volta para quem abriu ao fechar
 * (ciclo de dialogo da casa). A regra de busca e pura em `model/busca.ts`.
 * Comentario sem acento (catraca de i18n).
 */

export type CommandPaletteProps = {
  data: CardapioData;
  canManage: boolean;
  /** O texto da ultima mudanca que da para desfazer, ou null. */
  undoTitle: string | null;
  onRun: (command: PaletteCommand) => void;
  onClose: () => void;
};

type Sub = { text: string | null; product?: Product; imageUrl?: string | null };

export default function CommandPalette({ data, canManage, undoTitle, onRun, onClose }: CommandPaletteProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const portal = useSectionPortalTarget();
  useDialogLifecycle(ref, onClose);

  // Entrada com mola: a classe liga no quadro seguinte (sem ela, tudo visivel).
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => overlayRef.current?.classList.add("is-in"));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const { products, categories, groupsById, views } = data;
  const families = useMemo(() => flavorFamilies(products, groupsById), [products, groupsById]);
  const flavors = useMemo(
    () => families.flatMap((family) => family.rows.map((row) => ({ key: row.key, familyKey: family.key, name: row.name, row, family }))),
    [families],
  );
  const items = useMemo(() => {
    const actions = [
      ...(canManage ? [{ command: { kind: "new-product" } as const, title: t("cardapio.busca.newProduct") }] : []),
      ...PLACES.map((place) => ({
        command: { kind: "go", place } as const,
        title: t("cardapio.busca.goTo", { place: t(`cardapio.place.${place}`) }),
      })),
      ...(undoTitle ? [{ command: { kind: "undo" } as const, title: t("cardapio.busca.undoLast") }] : []),
    ];
    return paletteItems({
      query,
      products,
      categories,
      flavors,
      actions,
      canManage,
      pauseTitle: (name) => t("cardapio.busca.pause", { name }),
      resumeTitle: (name) => t("cardapio.busca.resume", { name }),
    });
  }, [query, products, categories, flavors, canManage, undoTitle, t]);
  const current = Math.min(index, Math.max(0, items.length - 1));
  const optionId = (position: number) => `${listId}-o${position}`;

  useEffect(() => {
    const element = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    element?.scrollIntoView?.({ block: "nearest" });
  }, [current, items]);

  const productById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);
  const categoryName = (id: string | null | undefined) =>
    categories.find((category) => category.id === id)?.name ?? t("cardapio.produtos.noCategory");

  const subOf = (item: PaletteItem): Sub => {
    const command = item.command;
    if (command.kind === "product" || command.kind === "pause" || command.kind === "resume") {
      const product = productById.get(command.productId);
      if (!product) return { text: null };
      if (command.kind !== "product") return { text: t(command.kind === "pause" ? "cardapio.busca.pauseHint" : "cardapio.busca.resumeHint"), product };
      const state = !product.isActive ? "offMenu" : product.isAvailable ? "selling" : "paused";
      const fromPrice = views.get(product.id)?.fromPrice ?? null;
      const price =
        product.priceCents > 0
          ? formatMoney(product.priceCents)
          : fromPrice
            ? `${t("cardapio.row.from")} ${formatMoney(fromPrice)}`
            : t("cardapio.row.noPrice");
      return { text: [categoryName(product.categoryId), t(`cardapio.state.${state}`), price].join(t("cardapio.busca.sep")), product };
    }
    if (command.kind === "flavor") {
      const flavor = flavors.find((entry) => entry.familyKey === command.familyKey && entry.name === command.name);
      if (!flavor) return { text: null };
      const parts = [flavor.family.label];
      if (!flavor.row.active) parts.push(t("cardapio.busca.flavorPaused"));
      return { text: parts.join(t("cardapio.busca.sep")), imageUrl: flavor.row.imageUrl };
    }
    if (command.kind === "category") {
      const count = products.filter((product) => product.categoryId === command.categoryId).length;
      return { text: t("cardapio.produtos.count", { count }) };
    }
    if (command.kind === "new-product") return { text: t("cardapio.busca.newProductHint") };
    if (command.kind === "undo") return { text: undoTitle };
    return { text: null };
  };

  const run = (position: number) => {
    const item = items[position];
    if (!item) return;
    onClose();
    onRun(item.command);
  };

  let lastGroup: PaletteGroup | null = null;
  return createPortal(
    <div
      ref={overlayRef}
      className="cdp-kov"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={ref} className="cdp-kp" role="dialog" aria-modal="true" aria-label={t("cardapio.busca.label")} tabIndex={-1}>
        <div className="cdp-kin">
          <Search aria-hidden="true" />
          <input
            type="text"
            role="combobox"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={query}
            placeholder={t("cardapio.busca.placeholder")}
            aria-label={t("cardapio.busca.label")}
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items.length ? optionId(current) : undefined}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setIndex(stepIndex(current, items.length, event.key));
              } else if (event.key === "Enter") {
                event.preventDefault();
                run(current);
              }
            }}
          />
        </div>
        <div className="cdp-kl" id={listId} role="listbox" ref={listRef} aria-label={t("cardapio.busca.results")}>
          {items.length ? (
            items.map((item, position) => {
              const heading = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              const sub = subOf(item);
              const selected = position === current;
              return (
                <div key={item.key} className="cdp-kg" role="presentation">
                  {heading && (
                    <p className="cdp-kh" role="presentation">
                      {t(heading === "actions" && !query ? "cardapio.busca.group.start" : `cardapio.busca.group.${heading}`)}
                    </p>
                  )}
                  <button
                    type="button"
                    role="option"
                    id={optionId(position)}
                    tabIndex={-1}
                    aria-selected={selected}
                    className="cdp-ko"
                    onMouseMove={() => {
                      if (!selected) setIndex(position);
                    }}
                    onClick={() => run(position)}
                  >
                    {sub.product ? (
                      <ProductPhoto product={sub.product} />
                    ) : sub.imageUrl !== undefined ? (
                      <span className="cdp-ph">{sub.imageUrl ? <img src={sub.imageUrl} alt="" loading="lazy" /> : null}</span>
                    ) : null}
                    <span className="cdp-ko-t">
                      <b>{item.title}</b>
                      {sub.text && <small>{sub.text}</small>}
                    </span>
                    {selected && (
                      <kbd className="cdp-kbd" aria-hidden="true">
                        <CornerDownLeft />
                      </kbd>
                    )}
                  </button>
                </div>
              );
            })
          ) : (
            <p className="cdp-knone">{t("cardapio.busca.none", { query: query.trim() })}</p>
          )}
        </div>
        <footer className="cdp-kf">
          <span>
            <kbd className="cdp-kbd">{t("cardapio.busca.keyUp")}</kbd>
            <kbd className="cdp-kbd">{t("cardapio.busca.keyDown")}</kbd>
            {t("cardapio.busca.hintPick")}
          </span>
          <span>
            <kbd className="cdp-kbd">{t("cardapio.busca.keyEnter")}</kbd>
            {t("cardapio.busca.hintRun")}
          </span>
          <span>
            <kbd className="cdp-kbd">{t("cardapio.busca.keyEsc")}</kbd>
            {t("cardapio.busca.hintClose")}
          </span>
        </footer>
      </div>
    </div>,
    portal ?? document.body,
  );
}
