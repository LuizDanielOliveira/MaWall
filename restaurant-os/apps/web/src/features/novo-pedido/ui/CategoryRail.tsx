import type { CSSProperties, ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useNp } from "../np-context";
import { ALL, PAUSED } from "../model/catalog-model";
import { useRailChips, type RailChip } from "./category-rail-model";
import { roveKeys } from "./rove";

/*
 * O TRILHO DE CATEGORIAS (Comanda viva, prototipo aprovado em 13/11/2026; so
 * de 1280 px para cima): a 1a coluna do corpo, chapada (trilho | cardapio |
 * comanda). "Tudo" e as categorias da marca com quantos vendem agora, e no pe
 * "Mostrar pausados" com quantos estao pausados. Tocar numa categoria filtra
 * o cardapio (decisao 5 do dono); em "Tudo", sem busca, o trilho acompanha a
 * rolagem (`ui.spy`, que o cardapio escreve).
 *
 * - Um grupo de radios com uma parada de Tab e setas (`roveKeys`), como os
 *   chips de antes: o leitor de tela ouve o mesmo papel (achado 66). O radio
 *   marcado e o filtro; a secao a vista so ganha o desenho (`data-spy`).
 * - Na Mesa (todas as marcas) as categorias vem por marca, com o nome dela
 *   num cabecalho que o leitor de tela pula (o grupo so tem radios).
 * - Pausado escondido por padrao (decisao 3 do dono): o pe mostra e esconde;
 *   na busca o pausado aparece riscado e o toque avisa no lugar.
 *
 * Comentario sem acento (catraca de i18n).
 */

export function CategoryRail() {
  const np = useNp();
  const { t, ui, setUi } = np;
  const shown = Boolean(ui.pausedShown);
  const { chips, total, paused, byBrand } = useRailChips();
  const category = ui.category === PAUSED ? ALL : ui.category || ALL;
  const current = ui.query.trim() ? "" : category;
  const spy = current === ALL && ui.spy ? ui.spy : null;

  const pick = (id: string) => setUi({ category: id, query: "", page: 0, hl: 0, spy: null, pop: null, popAnchor: null });

  const options: RailChip[] = [{ id: ALL, name: t("novoPedido.catalog.all"), count: total, brand: -1 }, ...chips];
  const active = Math.max(0, options.findIndex((option) => option.id === current));

  const items: ReactNode[] = [];
  let lastBrand = -2;
  options.forEach((option, index) => {
    if (byBrand && option.brand >= 0 && option.brand !== lastBrand) {
      lastBrand = option.brand;
      const brand = np.brands[option.brand];
      if (brand) {
        items.push(
          <div
            className="npc-rail-h"
            aria-hidden="true"
            key={`h${brand.id}`}
            style={{ ["--mk" as string]: `var(--ros-cat-${(option.brand % 6) + 1})` } as CSSProperties}
          >
            <i />
            {brand.name}
          </div>,
        );
      }
    }
    items.push(
      <button
        type="button"
        key={option.id}
        className="npc-rail-b"
        data-chip={option.id}
        data-spy={spy === option.id ? "" : undefined}
        data-rv=""
        role="radio"
        aria-checked={current === option.id}
        tabIndex={index === active ? 0 : -1}
        onClick={() => pick(option.id)}
      >
        <span className="npc-rail-nm">{option.name}</span>
        <span className="npc-rail-ct">{option.count}</span>
      </button>,
    );
  });

  return (
    <nav className="npc-rail" data-spying={spy ? "" : undefined}>
      <div
        className="npc-rail-in"
        role="radiogroup"
        aria-label={t("novoPedido.catalog.categories")}
        onKeyDown={(event) => roveKeys(event, 1)}
      >
        {items}
      </div>
      {paused ? (
        <div className="npc-rail-ft">
          <button
            type="button"
            className="npc-rail-b npc-rail-pz"
            id="npc-paused"
            aria-label={`${shown ? t("novoPedido.catalog.hidePaused") : t("novoPedido.catalog.showPaused")}, ${t("novoPedido.catalog.pausedCount", { count: paused })}`}
            onClick={() => setUi({ pausedShown: !shown, hl: 0 })}
          >
            {shown ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
            <span className="npc-rail-nm">{shown ? t("novoPedido.catalog.hidePaused") : t("novoPedido.catalog.showPaused")}</span>
            <span className="npc-rail-ct">{paused}</span>
          </button>
        </div>
      ) : null}
    </nav>
  );
}
