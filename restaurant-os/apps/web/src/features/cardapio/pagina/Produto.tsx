import { ChevronDown } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { retryableLazyComponent } from "../../../lib/retryable-lazy";
import type { CardapioActions } from "../hooks/use-cardapio-actions";
import type { CardapioData } from "../hooks/use-cardapio-data";
import type { CatalogActions } from "../hooks/use-catalog-actions";
import { useRowTexts } from "../hooks/use-row-texts";
import { formatMoney } from "../model/dinheiro";
import { MoneyField } from "../ui/MoneyField";
import { Switch } from "../ui/Switch";
import type { PageRow } from "./modelo";
import type { PaginaActions } from "./use-pagina-actions";

/*
 * UMA LINHA DO CARDAPIO: a foto, o nome e a descricao como o cliente le, o
 * preco para mudar ali mesmo, a chave de vender e o botao que abre o produto
 * NO LUGAR. Quem so ve o cardapio le a linha sem os controles.
 * O miolo aberto chega num pedaco proprio (`ProdutoAberto`), na primeira vez
 * que alguem abre um produto. Ao fechar, o miolo fica montado ate a animacao
 * acabar e so entao sai (o tempo confere que o produto continua fechado).
 * Comentario sem acento (catraca de i18n).
 */

const ProdutoAbertoLazy = retryableLazyComponent(() => import("./ProdutoAberto"));

export const CLOSE_MS = 360;

export type ProdutoProps = {
  row: PageRow;
  open: boolean;
  data: CardapioData;
  actions: CardapioActions | null;
  catalog: CatalogActions | null;
  pagina: PaginaActions | null;
  visibleIds: readonly string[];
  canMove: boolean;
  flavorQuery: string;
  flash: boolean;
  onToggle: () => void;
  onOpenProduct: (productId: string) => void;
};

export function Produto({
  row,
  open,
  data,
  actions,
  catalog,
  pagina,
  visibleIds,
  canMove,
  flavorQuery,
  flash,
  onToggle,
  onOpenProduct,
}: ProdutoProps) {
  const { t } = useTranslation();
  const { product, view, flavorHits } = row;
  const texts = useRowTexts(product, view, data.stations);
  const manage = Boolean(actions?.enabled && catalog && pagina);
  const busy = actions?.isPending(product.id) ?? false;
  const byFlavor = !(product.priceCents > 0) && Boolean(view?.fromPrice);
  const was = !byFlavor && product.compareAtCents && product.compareAtCents > product.priceCents ? product.compareAtCents : null;
  const paused = product.isActive && !product.isAvailable;

  // O miolo: monta ao abrir, mostra no quadro seguinte (a altura anima) e
  // desmonta depois da animacao de fechar.
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);
  const rootRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) {
      setMounted(true);
      const timer = window.setTimeout(() => {
        setShown(true);
        rootRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
      }, 20);
      return () => window.clearTimeout(timer);
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  const chips = [
    flavorHits.length ? { tone: "ok", text: flavorHits.length > 1 ? t("cardapio.pagina.hit", { name: flavorHits[0], count: flavorHits.length - 1 }) : t("cardapio.pagina.hitOnly", { name: flavorHits[0] }) } : null,
    product.isActive && texts.missing ? { tone: "warn", text: texts.missing } : null,
    product.isActive && texts.reason ? { tone: "warn", text: texts.reason } : null,
  ].filter((chip): chip is { tone: string; text: string } => chip !== null);

  const body = (
    <>
      {product.imageUrl ? (
        <span className="cpg-ph">
          <img src={product.imageUrl} alt="" loading="lazy" decoding="async" />
        </span>
      ) : (
        <span className="cpg-ph is-empty">{t("cardapio.row.noPhoto")}</span>
      )}
      <span className="cpg-txt">
        <b className="cpg-name">{product.name}</b>
        <span className="cpg-desc">{product.description?.trim() || t("cardapio.pagina.noDescription")}</span>
        {chips.length > 0 && (
          <span className="cpg-chips">
            {chips.map((chip) => (
              <span key={chip.text} className={`cpg-chip is-${chip.tone}`}>
                {chip.text}
              </span>
            ))}
          </span>
        )}
      </span>
    </>
  );

  return (
    <article
      ref={rootRef}
      className={`cpg-item${open ? " is-open" : ""}${paused || !product.isActive ? " is-paused" : ""}${flash ? " is-flash" : ""}`}
      id={`cpg-p-${product.id}`}
      data-product={product.id}
      data-flip-id={product.id}
    >
      <div className={`cpg-row${manage && product.isActive ? "" : " is-read"}`}>
        {manage && product.isActive ? (
          <button type="button" className="cpg-main" aria-expanded={open} onClick={onToggle}>
            {body}
          </button>
        ) : (
          <div className="cpg-main">{body}</div>
        )}
        <div className="cpg-price">
          {byFlavor ? (
            <span className="cpg-pr">
              <small>{t("cardapio.row.from")}</small>
              <b>{formatMoney(view?.fromPrice ?? 0)}</b>
            </span>
          ) : manage && actions && product.isActive ? (
            <>
              {was && <small className="cpg-was">{formatMoney(was)}</small>}
              <MoneyField
                value={product.priceCents}
                label={t("cardapio.produtos.priceLabel", { name: product.name })}
                error={actions.errorOf(product.id, "price")}
                busy={busy}
                refuseZero
                flow
                onCommit={(cents) => actions.setPrice(product, cents)}
              />
            </>
          ) : (
            <span className="cpg-pr">
              {was && <small className="cpg-was">{formatMoney(was)}</small>}
              <b>{product.priceCents > 0 ? formatMoney(product.priceCents) : t("cardapio.row.noPrice")}</b>
            </span>
          )}
        </div>
        <div className="cpg-state">
          {!product.isActive ? (
            manage && actions ? (
              <button type="button" className="cdp-btn" disabled={busy} onClick={() => void actions.setActive(product, true)}>
                {t("cardapio.produtos.putBack")}
              </button>
            ) : (
              <span className="cpg-chip is-warn">{t("cardapio.state.offMenu")}</span>
            )
          ) : manage && actions ? (
            <Switch
              checked={product.isAvailable}
              text={t(product.isAvailable ? "cardapio.state.selling" : "cardapio.state.paused")}
              label={t(product.isAvailable ? "cardapio.produtos.switchOn" : "cardapio.produtos.switchOff", { name: product.name })}
              busy={busy}
              onChange={(next) => void actions.setAvailability(product, next)}
            />
          ) : (
            <span className={`cpg-chip ${product.isAvailable ? "is-ok" : "is-warn"}`}>
              {t(product.isAvailable ? "cardapio.state.selling" : "cardapio.state.paused")}
            </span>
          )}
          {(actions?.errorOf(product.id, "availability") || actions?.errorOf(product.id, "active") || actions?.errorOf(product.id, "undo")) && (
            <small className="cdp-err" role="alert">
              {actions.errorOf(product.id, "availability") ?? actions.errorOf(product.id, "active") ?? actions.errorOf(product.id, "undo")}
            </small>
          )}
        </div>
        {manage && product.isActive && (
          <button
            type="button"
            className={`cdp-btn cpg-open${open ? " is-on" : ""}`}
            aria-expanded={open}
            aria-label={t(open ? "cardapio.pagina.closeProduct" : "cardapio.produtos.open", { name: product.name })}
            onClick={onToggle}
          >
            {t(open ? "cardapio.pagina.close" : "cardapio.pagina.open")}
            <ChevronDown aria-hidden="true" />
          </button>
        )}
      </div>
      {mounted && manage && actions && catalog && pagina && (
        <div className={`cpg-fold${shown && open ? " is-shown" : ""}`}>
          <div className="cpg-fold-in">
            <Suspense fallback={<p className="cpg-note cpg-loading">{t("cardapio.pagina.loading")}</p>}>
              <ProdutoAbertoLazy
                product={product}
                view={view}
                data={data}
                actions={actions}
                catalog={catalog}
                pagina={pagina}
                visibleIds={visibleIds}
                canMove={canMove}
                initialFlavorQuery={flavorHits.length ? flavorQuery : ""}
                onClose={onToggle}
                onOpenProduct={onOpenProduct}
              />
            </Suspense>
          </div>
        </div>
      )}
    </article>
  );
}
