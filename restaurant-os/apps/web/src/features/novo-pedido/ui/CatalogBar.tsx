import { useMemo, type KeyboardEvent } from "react";
import { Check, ChevronDown, Search, Store, X } from "lucide-react";
import { useNp } from "../np-context";
import { clamp } from "../hooks/use-box";
import { ALL, inBrand, qtyForProduct, visibleEntries } from "../model/catalog-model";
import { searchHighlight, stepHighlight } from "../model/catalog-board";
import { PopFrame } from "./bits";

/*
 * A BARRA DE CIMA DO CARDAPIO (prototipo v4 aprovado em 11/11/2026): a marca
 * do pedido e a busca. A casca do modal a desenha no modo cardapio da tela
 * larga; o quadro (`Catalog`) mostra o resultado com o encaixe congelado.
 *
 * - "2 coca" soma 2 (`parseQuery` do real); Enter poe o destacado (que pula
 *   o pausado) e seleciona o texto (o proximo nome substitui); setas trocam
 *   o destacado; Esc limpa a busca antes de qualquer outra coisa.
 * - A legenda dentro do campo: quantos produtos, "Enter poe 2x" e "precos
 *   em R$" (o quadro mostra o preco curto).
 * - A marca: o seletor do real (`#np-brand`), com a confirmacao de troca. Na
 *   Mesa nao ha marca.
 *
 * Comentario sem acento (catraca de i18n).
 */

/** A moeda do "precos em R$", tirada do formato da casa. */
const currencyOf = (money: (cents: number) => string) =>
  money(0).replace(/[\d\s.,\u00a0\u202f-]/g, "") || "R$";

export function CatalogBar() {
  const np = useNp();
  const showBrand = np.brands.length >= 2 && np.draft.channel !== "mesa";
  return (
    <>
      {showBrand ? <BrandSelector /> : null}
      <CatalogSearch />
    </>
  );
}

export function CatalogSearch() {
  const np = useNp();
  const { t, ui, setUi, mode } = np;
  const result = useMemo(
    () => visibleEntries(np.entries, { category: ui.category, query: ui.query }),
    [np.entries, ui.category, ui.query],
  );
  const shown = useMemo(
    () => (result.term ? result.list.length : visibleEntries(np.entries, { category: ui.category || ALL, query: "" }).list.length),
    [np.entries, result, ui.category],
  );

  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && ui.query) {
      event.preventDefault();
      event.stopPropagation();
      setUi({ query: "", page: 0, hl: 0 });
      return;
    }
    if (!result.term || !result.list.length) return;
    // So o que esta A VISTA no quadro (o "Mais N" esconde o resto): o destaque
    // e o Enter nunca pegam um produto que o caixa nao ve.
    const shownRows = document.querySelectorAll("#np-qboard [data-prod]").length;
    const visible = shownRows ? result.list.slice(0, shownRows) : result.list;
    if (event.key === "Enter") {
      event.preventDefault();
      const index = clamp(searchHighlight(visible, ui.hl), 0, visible.length - 1);
      const entry = result.list[index];
      const row =
        [...document.querySelectorAll<HTMLElement>("#np-qboard [data-prod]")].find(
          (element) => element.dataset.prod === entry.product.id,
        ) ?? null;
      np.act.tapProduct(entry, row, qtyForProduct(entry.product.name, ui.query, result.qty));
      // O campo e lido AGORA (o React zera `currentTarget` depois do evento):
      // selecionado, o proximo nome substitui o anterior.
      const input = event.currentTarget;
      requestAnimationFrame(() => {
        if (document.activeElement === input) input.select();
      });
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setUi({ hl: stepHighlight(visible, ui.hl, event.key === "ArrowDown" ? 1 : -1) });
    }
  };

  // Quantos o Enter poe no destacado (o numero pode ser parte do nome dele).
  const lit = result.list[clamp(searchHighlight(result.list, ui.hl), 0, Math.max(0, result.list.length - 1))];
  const enterQty = lit ? qtyForProduct(lit.product.name, ui.query, result.qty) : result.qty;
  const caption = [
    t("novoPedido.catalog.count", { count: shown }),
    result.term && enterQty > 1 ? t("novoPedido.catalog.enterPuts", { count: enterQty }) : "",
    t("novoPedido.catalog.prices", { currency: currencyOf(np.money) }),
  ].filter(Boolean);

  return (
    <label className="np-search np-qsearch">
      <Search size={18} aria-hidden="true" />
      <input
        id="np-search"
        data-autofocus={np.draft.channel === "balcao" || mode !== "wide" ? "" : undefined}
        type="text"
        autoComplete="off"
        spellCheck={false}
        placeholder={t("novoPedido.catalog.searchHint")}
        aria-label={t("novoPedido.catalog.searchLabel")}
        aria-describedby="np-qcap"
        value={ui.query}
        onChange={(event) => setUi({ query: event.target.value, page: 0, hl: 0 })}
        onKeyDown={onKey}
      />
      <span className="np-qcap" id="np-qcap" aria-live="polite">
        {result.term ? <b>{caption[0]}</b> : caption[0]}
        {caption.slice(1).map((part) => ` \u00b7 ${part}`)}
      </span>
      {ui.query ? (
        <button
          type="button"
          className="np-icon-btn np-qclear"
          aria-label={t("novoPedido.catalog.clear")}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setUi({ query: "", page: 0, hl: 0 });
            np.act.focus("#np-search");
          }}
        >
          <X size={18} aria-hidden="true" />
        </button>
      ) : (
        <span className="np-kbd" aria-hidden="true">
          /
        </span>
      )}
    </label>
  );
}

/** O seletor da marca do pedido (o `#np-brand` do real) no desenho da barra. */
export function BrandSelector() {
  const np = useNp();
  const { t, draft } = np;
  const name = draft.brandId ? np.brandName(draft.brandId) : "";
  return (
    <span className="np-qbrandw">
      <button
        type="button"
        className="np-brand np-qbrand"
        id="np-brand"
        aria-haspopup="menu"
        aria-expanded={np.ui.pop?.id === "brand"}
        aria-label={t("novoPedido.brand.label", { name: name || t("novoPedido.brand.all") })}
        onClick={(event) => np.act.openPop({ id: "brand" }, event.currentTarget)}
        key={`b${draft.brandId ?? ""}`}
      >
        <Store size={16} aria-hidden="true" />
        <span className="np-qbrand-tx">
          <small>{draft.brandAuto ? t("novoPedido.brand.pick") : t("novoPedido.brand.menu")}</small>
          <b>{name || t("novoPedido.brand.all")}</b>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {np.ui.pop?.id === "brand" ? <BrandMenu /> : null}
    </span>
  );
}

/** O menu da marca do real: trocar com itens que saem pede confirmacao. */
export function BrandMenu() {
  const np = useNp();
  const { t, draft, ui } = np;
  const pop = ui.pop?.id === "brand" ? ui.pop : null;
  const confirm = pop && "confirm" in pop ? pop.confirm : undefined;
  const outOf = (brandId: string) =>
    draft.lines.filter((line) => {
      const product = np.productById.get(line.productId);
      return product ? !inBrand(product, brandId) : false;
    }).length;
  if (confirm) {
    const leave = outOf(confirm);
    const keep = draft.lines.length - leave;
    return (
      <PopFrame label={t("novoPedido.brand.menu")} focusKey={`c${confirm}`}>
        <div className="np-pop-confirm">
          <p>{t("novoPedido.brand.confirm", { name: np.brandName(confirm) })}</p>
          <p className="np-pop-hint">
            {[keep ? t("novoPedido.brand.keep", { count: keep }) : "", leave ? t("novoPedido.brand.leave", { count: leave }) : ""]
              .filter(Boolean)
              .join(" ")}
          </p>
          <div className="np-acts">
            <button type="button" className="np-btn" data-v="primary" onClick={() => np.act.setBrand(confirm, true)}>
              {keep ? t("novoPedido.brand.switchKeep", { count: keep }) : t("novoPedido.brand.switch")}
            </button>
            <button type="button" className="np-btn" data-v="ghost" data-autofocus="" onClick={np.act.closePop}>
              {t("novoPedido.brand.cancel")}
            </button>
          </div>
        </div>
      </PopFrame>
    );
  }
  return (
    <PopFrame label={t("novoPedido.brand.menu")} focusKey="list">
      <p className="np-pop-hint">{t("novoPedido.brand.hint")}</p>
      {np.brands.map((brand, index) => (
        <button
          type="button"
          key={brand.id}
          className="np-pop-item"
          role="menuitemradio"
          aria-checked={draft.brandId === brand.id}
          data-autofocus={draft.brandId === brand.id || (!draft.brandId && index === 0) ? "" : undefined}
          onClick={() => {
            if (draft.brandId && draft.brandId !== brand.id && outOf(brand.id)) {
              np.setUi({ pop: { id: "brand", confirm: brand.id } });
            } else {
              np.act.setBrand(brand.id);
            }
          }}
        >
          <span className="np-mk" style={{ ["--mk" as string]: `var(--ros-cat-${(index % 6) + 1})` }} aria-hidden="true" />
          <span className="np-tx">
            <b>{brand.name}</b>
            <small>{t("novoPedido.brand.products", { count: brand.count })}</small>
          </span>
          {draft.brandId === brand.id ? <Check size={18} aria-hidden="true" /> : null}
        </button>
      ))}
      {!draft.lines.length ? (
        <button
          type="button"
          className="np-pop-item"
          role="menuitemradio"
          aria-checked={!draft.brandId}
          onClick={() => np.act.setBrand(null)}
        >
          <span className="np-mk" aria-hidden="true" />
          <span className="np-tx">
            <b>{t("novoPedido.brand.byFirst")}</b>
            <small>{t("novoPedido.brand.byFirstHint")}</small>
          </span>
        </button>
      ) : null}
    </PopFrame>
  );
}
