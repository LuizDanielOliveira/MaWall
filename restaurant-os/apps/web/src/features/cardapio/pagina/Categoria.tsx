import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category } from "../../../lib/api";
import type { BulkActions } from "../hooks/use-bulk-actions";
import type { CardapioActions } from "../hooks/use-cardapio-actions";
import type { CardapioData } from "../hooks/use-cardapio-data";
import type { CatalogActions } from "../hooks/use-catalog-actions";
import { orderPatches, storesBodyOf, toggleStore } from "../model/categorias";
import { moneyErrorKey, parseMoneyTyped } from "../model/dinheiro";
import { storesOfCategory } from "../model/lojas";
import { Switch } from "../ui/Switch";
import { TextCommit } from "../ui/TextCommit";
import { Produto } from "./Produto";
import type { PageSection } from "./modelo";
import type { PaginaActions } from "./use-pagina-actions";

/*
 * UMA CATEGORIA DA PAGINA: o nome (que se muda ali), as setas da ordem, as
 * "Opcoes" (mostrar na loja, em quais lojas, pausar ou voltar todos) e os
 * produtos dela, com o botao de adicionar no fim.
 * A ordem das categorias e uma so para todas as lojas: a conta e sobre a
 * lista crua (`model/categorias.ts`).
 * O servidor nao tem rota para apagar categoria: para sumir da loja, a
 * categoria se desliga em "Mostrar na loja".
 * Comentario sem acento (catraca de i18n).
 */

export type CategoriaProps = {
  section: PageSection;
  /** Posicao entre as categorias que a tela mostra, e quantas sao. */
  index: number;
  count: number;
  visibleCategories: readonly Category[];
  data: CardapioData;
  actions: CardapioActions | null;
  catalog: CatalogActions | null;
  bulk: BulkActions | null;
  pagina: PaginaActions | null;
  canManageBrands: boolean;
  filtering: boolean;
  query: string;
  openId: string | null;
  flashId: string | null;
  onToggleProduct: (productId: string) => void;
  onOpenProduct: (productId: string) => void;
};

function Line({ title, note, error, children }: { title: string; note?: string | null; error?: string | null; children: React.ReactNode }) {
  return (
    <div className="cpg-rule">
      <span className="cpg-rule-t">
        <b>{title}</b>
        {note && <small>{note}</small>}
        {error && (
          <small className="cdp-err" role="alert">
            {error}
          </small>
        )}
      </span>
      {children}
    </div>
  );
}

function NewProduct({ category, pagina, onCreated }: { category: Category | null; pagina: PaginaActions; onCreated: (productId: string) => void }) {
  const { t } = useTranslation();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = pagina.isBusy(`new:${category?.id ?? ""}`);
  const where = category?.name ?? t("cardapio.pagina.noCategory");

  async function create() {
    const clean = name.trim();
    if (clean.length < 2) {
      setError(t("cardapio.textShort", { count: 2 }));
      return;
    }
    let cents = 0;
    if (price.trim()) {
      const parsed = parseMoneyTyped(price);
      if (!parsed.ok) {
        setError(t(moneyErrorKey(parsed.code)));
        return;
      }
      cents = parsed.cents;
    }
    setError(null);
    const result = await pagina.createProduct(category, clean, cents);
    if (result.ok) {
      setName("");
      setPrice("");
      setOpen(false);
      onCreated(result.value.id);
    } else if (result.error) setError(result.error);
  }

  if (!open)
    return (
      <button type="button" className="cpg-add" onClick={() => setOpen(true)}>
        <Plus aria-hidden="true" />
        {t("cardapio.pagina.addProduct", { name: where })}
      </button>
    );
  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") void create();
    if (event.key === "Escape") setOpen(false);
  };
  return (
    <div className="cpg-new">
      <b className="cpg-wide">{t("cardapio.pagina.newProduct.title", { name: where })}</b>
      <input
        className="cdp-inp"
        type="text"
        autoFocus
        value={name}
        disabled={busy}
        maxLength={120}
        aria-label={t("cardapio.pagina.newProduct.name")}
        aria-describedby={error ? errorId : undefined}
        placeholder={t("cardapio.pagina.newProduct.nameHint")}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={onKey}
      />
      <input
        className="cdp-inp cpg-num"
        type="text"
        inputMode="decimal"
        value={price}
        disabled={busy}
        aria-label={t("cardapio.pagina.newProduct.price")}
        placeholder={t("cardapio.pagina.pricePlaceholder")}
        onChange={(event) => setPrice(event.target.value)}
        onKeyDown={onKey}
      />
      <button type="button" className="cdp-btn" disabled={busy} onClick={() => setOpen(false)}>
        {t("cardapio.pagina.cancel")}
      </button>
      <button type="button" className="cdp-btn is-pri" disabled={busy} aria-busy={busy || undefined} onClick={() => void create()}>
        {t("cardapio.pagina.newProduct.create")}
      </button>
      {error ? (
        <small id={errorId} className="cdp-err cpg-wide" role="alert">
          {error}
        </small>
      ) : (
        <small className="cpg-hint cpg-wide">{t("cardapio.pagina.newProduct.help")}</small>
      )}
    </div>
  );
}

export function Categoria({
  section,
  index,
  count,
  visibleCategories,
  data,
  actions,
  catalog,
  bulk,
  pagina,
  canManageBrands,
  filtering,
  query,
  openId,
  flashId,
  onToggleProduct,
  onOpenProduct,
}: CategoriaProps) {
  const { t } = useTranslation();
  const [options, setOptions] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { category, rows } = section;
  const manage = Boolean(catalog?.enabled && category);
  const busy = category ? (catalog?.isPending(category.id) ?? false) : false;
  const visibleIds = rows.filter((row) => row.product.isActive).map((row) => row.product.id);
  const target = category ? { entity: "category" as const, id: category.id, name: category.name } : null;
  const stores = category ? storesOfCategory(category, data.lens.brands) : [];
  const showStores = data.lens.enabled && data.lens.brands.length > 1 && canManageBrands;
  const inCategory = category ? data.products.filter((product) => product.categoryId === category.id && product.isActive) : [];

  async function move(step: -1 | 1) {
    if (!catalog || !category) return;
    const patches = orderPatches(data.allCategories, visibleCategories, index, step);
    if (!patches.length) return;
    setNotice(null);
    const byId = new Map(data.allCategories.map((item) => [item.id, item]));
    const result = await catalog.patchMany(
      patches.map((patch) => ({
        entity: "category",
        id: patch.id,
        name: byId.get(patch.id)?.name ?? "",
        before: { sortOrder: patch.before },
        after: { sortOrder: patch.sortOrder },
      })),
      { key: step < 0 ? "cardapio.history.categoryUp" : "cardapio.history.categoryDown", params: { name: category.name } },
    );
    if (result?.failed.length) setNotice(t("cardapio.categorias.orderFailed", { names: result.names, reason: result.reason ?? "" }));
  }

  async function all(action: "pause" | "resume") {
    if (!bulk || !inCategory.length) return;
    setNotice(null);
    const outcome = await bulk.runServer(action, inCategory);
    const bad = outcome?.lines.find((line) => line.tone === "bad");
    if (bad) setNotice(t(bad.key, bad.params));
  }

  return (
    <section className={`cpg-cat${category && !category.isActive ? " is-hidden" : ""}`} id={`cpg-c-${section.key}`} data-category={section.key} data-flip-id={`c-${section.key}`}>
      <header className="cpg-cat-h">
        {manage && target && catalog && category ? (
          <span className="cpg-cat-n">
            <TextCommit
              value={category.name}
              label={t("cardapio.pagina.category.name")}
              className="cpg-cat-inp"
              grow
              maxLength={80}
              disabled={busy}
              error={catalog.errorOf("category", category.id, "name")}
              onCommit={(name) =>
                catalog.patch(target, { name: category.name }, { name }, "name", {
                  key: "cardapio.history.categoryName",
                  params: { from: category.name, to: name },
                })
              }
            />
          </span>
        ) : (
          <h3 className="cpg-cat-t">{category?.name ?? t("cardapio.pagina.noCategory")}</h3>
        )}
        <span className="cpg-cat-q">{t("cardapio.pagina.category.count", { count: section.total })}</span>
        {category && !category.isActive && <span className="cpg-chip is-warn">{t("cardapio.pagina.category.hidden")}</span>}
        {manage && (
          <>
            <button
              type="button"
              className="cdp-btn is-icon"
              disabled={index <= 0 || busy || filtering}
              aria-label={t("cardapio.pagina.category.up", { name: category?.name ?? "" })}
              onClick={() => void move(-1)}
            >
              <ChevronUp aria-hidden="true" />
            </button>
            <button
              type="button"
              className="cdp-btn is-icon"
              disabled={index >= count - 1 || busy || filtering}
              aria-label={t("cardapio.pagina.category.down", { name: category?.name ?? "" })}
              onClick={() => void move(1)}
            >
              <ChevronDown aria-hidden="true" />
            </button>
            <button type="button" className={`cdp-btn${options ? " is-on" : ""}`} aria-expanded={options} onClick={() => setOptions(!options)}>
              {t(options ? "cardapio.pagina.close" : "cardapio.pagina.category.options")}
            </button>
          </>
        )}
      </header>
      {notice && (
        <p className="cdp-err cpg-cat-e" role="alert">
          {notice}
        </p>
      )}
      {options && manage && target && catalog && category && (
        <div className="cpg-panel">
          <Line
            title={t("cardapio.pagina.category.show")}
            note={t(category.isActive ? "cardapio.pagina.category.showOn" : "cardapio.pagina.category.showOff")}
            error={catalog.errorOf("category", category.id, "active")}
          >
            <Switch
              checked={category.isActive}
              text={t(category.isActive ? "cardapio.pagina.yes" : "cardapio.pagina.no")}
              label={t("cardapio.pagina.category.show")}
              busy={busy}
              onChange={(isActive) =>
                void catalog.patch(target, { isActive: category.isActive }, { isActive }, "active", {
                  key: isActive ? "cardapio.history.categoryOn" : "cardapio.history.categoryOff",
                  params: { name: category.name },
                })
              }
            />
          </Line>
          {showStores && (
            <Line
              title={t("cardapio.pagina.category.stores")}
              note={t("cardapio.pagina.category.storesNote")}
              error={catalog.errorOf("category", category.id, "stores")}
            >
              <span className="cpg-duo">
                {data.lens.brands.map((store) => {
                  const on = stores.includes(store.id);
                  const storeName = store.name || t("cardapio.store.main");
                  return (
                    <button
                      key={store.id}
                      type="button"
                      className="cpg-pill"
                      aria-pressed={on}
                      disabled={busy || (on && stores.length <= 1)}
                      onClick={() => {
                        const body = toggleStore(category, store.id, data.lens.brands);
                        if (!body) return;
                        void catalog.patch(target, storesBodyOf(category), body, "stores", {
                          key: on ? "cardapio.history.categoryStoreOff" : "cardapio.history.categoryStoreOn",
                          params: { name: category.name, store: storeName },
                        });
                      }}
                    >
                      {storeName}
                    </button>
                  );
                })}
              </span>
            </Line>
          )}
          {bulk && (
            <Line
              title={t("cardapio.pagina.category.all")}
              note={
                section.total
                  ? t("cardapio.pagina.category.allNote", { selling: section.total - section.paused, paused: section.paused })
                  : t("cardapio.pagina.category.empty")
              }
            >
              <span className="cpg-duo">
                <button
                  type="button"
                  className="cdp-btn"
                  disabled={bulk.busy !== null || section.total === section.paused}
                  onClick={() => void all("pause")}
                >
                  {t("cardapio.pagina.category.pauseAll")}
                </button>
                <button type="button" className="cdp-btn" disabled={bulk.busy !== null || section.paused === 0} onClick={() => void all("resume")}>
                  {t("cardapio.pagina.category.resumeAll")}
                </button>
              </span>
            </Line>
          )}
        </div>
      )}
      {section.total === 0 && !filtering && <p className="cpg-note">{t("cardapio.pagina.category.emptyHelp")}</p>}
      {rows.map((row) => (
        <Produto
          key={row.product.id}
          row={row}
          open={openId === row.product.id}
          data={data}
          actions={actions}
          catalog={catalog}
          pagina={pagina}
          visibleIds={visibleIds}
          canMove={!filtering}
          flavorQuery={query}
          flash={flashId === row.product.id}
          onToggle={() => onToggleProduct(row.product.id)}
          onOpenProduct={onOpenProduct}
        />
      ))}
      {pagina?.enabled && !filtering && <NewProduct category={category} pagina={pagina} onCreated={onOpenProduct} />}
    </section>
  );
}
