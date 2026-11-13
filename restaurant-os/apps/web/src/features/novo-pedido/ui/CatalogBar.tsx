import { useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from "react";
import { AlertTriangle, Search, X } from "lucide-react";
import { useNp } from "../np-context";
import { clamp } from "../hooks/use-box";
import { ALL, inBrand, qtyForProduct, shelfEntries, visibleEntries } from "../model/catalog-model";
import { searchHighlight, stepHighlight } from "../model/catalog-board";

/*
 * A BARRA DE CIMA DO CARDAPIO (so de 1280 px para cima): as marcas e a busca.
 * A casca do modal desenha os dois no cabecalho (Comanda viva, 13/11/2026); os
 * cartoes (`Catalog`) mostram o resultado.
 *
 * - "2 coca" soma 2 (`parseQuery` do real); Enter poe o destacado (que pula
 *   o pausado) e seleciona o texto (o proximo nome substitui); setas trocam
 *   o destacado; Esc limpa a busca antes de qualquer outra coisa.
 * - A legenda dentro do campo: quantos produtos e "Enter poe 2x".
 * - As marcas em botoes (`BrandButtons`): trocar com itens que saem pede a
 *   confirmacao de hoje (fica o que as duas vendem) na faixa do topo do
 *   cardapio (`BrandSwitchBar`). Na Mesa, um botao parado: todas as marcas.
 *
 * Comentario sem acento (catraca de i18n).
 */

export function CatalogSearch() {
  const np = useNp();
  const { t, ui, setUi, mode } = np;
  const result = useMemo(
    () => visibleEntries(np.entries, { category: ui.category, query: ui.query }),
    [np.entries, ui.category, ui.query],
  );
  const shown = useMemo(
    () =>
      result.term
        ? result.list.length
        : visibleEntries(shelfEntries(np.entries, Boolean(ui.pausedShown), np.soldAtOpen), { category: ui.category || ALL, query: "" })
            .list.length,
    [np.entries, result, ui.category, ui.pausedShown, np.soldAtOpen],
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
    // Todo resultado esta nos cartoes (a regiao rola): o destaque anda por todos.
    const visible = result.list;
    if (event.key === "Enter") {
      event.preventDefault();
      const index = clamp(searchHighlight(visible, ui.hl), 0, visible.length - 1);
      const entry = result.list[index];
      const row =
        [...document.querySelectorAll<HTMLElement>(".npc-work [data-prod]")].find(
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

/** A cor da marca: a mesma regua do seletor de antes (`--ros-cat-1..6`). */
const brandColor = (index: number) => ({ ["--mk" as string]: `var(--ros-cat-${(index % 6) + 1})` }) as CSSProperties;

/** Quantos itens da comanda a marca nao vende (saem na troca). */
function useOutOf() {
  const np = useNp();
  return (brandId: string) =>
    np.draft.lines.filter((line) => {
      const product = np.productById.get(line.productId);
      return product ? !inBrand(product, brandId) : false;
    }).length;
}

/**
 * As marcas do pedido em botoes (Comanda viva, 13/11/2026). A regra e a do
 * menu de antes: a marca nova que tiraria itens pede a confirmacao (na faixa
 * do topo do cardapio); sem itens, tocar a marca escolhida de novo volta para
 * "Pelo 1o item". O `#np-brand` e o botao da marca escolhida (ou o 1o): e
 * para onde o foco volta depois da troca.
 */
export function BrandButtons() {
  const np = useNp();
  const { t, draft } = np;
  const outOf = useOutOf();
  if (draft.channel === "mesa") {
    return (
      <span className="np-brand np-static npc-brand-all">
        <i aria-hidden="true" />
        {t("novoPedido.brand.mesaAll")}
      </span>
    );
  }
  const anchorId = draft.brandId && np.brands.some((brand) => brand.id === draft.brandId) ? draft.brandId : np.brands[0]?.id;
  const empty = !draft.lines.length;
  // Nenhuma marca escolhida: a marca sai do 1o item (a regra de hoje). Os
  // botoes ficam soltos e a legenda curta diz isso, ao lado e no leitor de tela.
  const byFirst = !draft.brandId;
  return (
    <div
      className="npc-brands"
      role="group"
      aria-label={t("novoPedido.brand.menu")}
      aria-describedby={byFirst ? "npc-brand-hint" : undefined}
      data-first={byFirst ? "" : undefined}
    >
      {byFirst ? (
        <span className="npc-brand-hint" id="npc-brand-hint" title={t("novoPedido.brand.byFirstHint")}>
          {t("novoPedido.brand.byFirst")}
        </span>
      ) : null}
      {np.brands.map((brand, index) => {
        const on = draft.brandId === brand.id;
        return (
          <button
            type="button"
            key={brand.id}
            className="np-brand npc-brand"
            id={brand.id === anchorId ? "np-brand" : undefined}
            aria-pressed={on}
            title={on && empty ? t("novoPedido.brand.unpick") : brand.name}
            style={brandColor(index)}
            onClick={(event) => {
              if (on) {
                // A marca escolhida de novo: sem itens, volta para "Pelo 1o item" (o menu de antes).
                if (empty) np.act.setBrand(null);
                return;
              }
              if (draft.brandId && outOf(brand.id)) np.act.openPop({ id: "brand", confirm: brand.id }, event.currentTarget);
              else np.act.setBrand(brand.id);
            }}
          >
            <i aria-hidden="true" />
            <span className="npc-brand-nm">{brand.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * A confirmacao da troca de marca (a regra de hoje, decisao 4 do dono) no
 * desenho da faixa do prototipo: "A comanda tem itens da X. Trocar para Y?",
 * o que fica e o que sai, "Trocar e manter N" e "Cancelar". O foco entra no
 * "Cancelar"; o Esc e o "Cancelar" devolvem o foco ao botao da marca.
 */
export function BrandSwitchBar() {
  const np = useNp();
  const { t, draft, ui } = np;
  const outOf = useOutOf();
  const ref = useRef<HTMLDivElement | null>(null);
  const confirm = ui.pop?.id === "brand" && "confirm" in ui.pop ? ui.pop.confirm : undefined;
  useLayoutEffect(() => {
    if (confirm) ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus({ preventScroll: true });
  }, [confirm]);
  if (!confirm) return null;
  const leave = outOf(confirm);
  const keep = draft.lines.length - leave;
  return (
    <div className="npc-bar" role="group" aria-label={t("novoPedido.brand.menu")} ref={ref} key={confirm}>
      <AlertTriangle size={18} aria-hidden="true" />
      <p className="npc-bar-tx">
        <b>{t("novoPedido.brand.bar", { from: np.brandName(draft.brandId), to: np.brandName(confirm) })}</b>
        <span>
          {[keep ? t("novoPedido.brand.keep", { count: keep }) : "", leave ? t("novoPedido.brand.leave", { count: leave }) : ""]
            .filter(Boolean)
            .join(" ")}
        </span>
      </p>
      <button type="button" className="np-btn" data-v="ghost" data-autofocus="" onClick={np.act.closePop}>
        {t("novoPedido.brand.cancel")}
      </button>
      <button type="button" className="np-btn" data-v="primary" onClick={() => np.act.setBrand(confirm, true)}>
        {keep ? t("novoPedido.brand.switchKeep", { count: keep }) : t("novoPedido.brand.switch")}
      </button>
    </div>
  );
}
