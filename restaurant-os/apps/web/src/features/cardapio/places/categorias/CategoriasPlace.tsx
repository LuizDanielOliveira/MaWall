import { ChevronDown, ChevronUp, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category } from "../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import { createCategory } from "../../api/cardapio-client";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import type { CatalogActions } from "../../hooks/use-catalog-actions";
import { useListFlip } from "../../hooks/use-list-flip";
import { categoryTones } from "../../model/agrupar";
import {
  newCategoryStores,
  orderedCategories,
  orderPatches,
  PUBLIC_NOTE_MAX,
  storesBodyOf,
  toggleStore,
} from "../../model/categorias";
import { storesOfCategory } from "../../model/lojas";
import { Switch } from "../../ui/Switch";
import { TextCommit } from "../../ui/TextCommit";
import "./cardapio-categorias.css";

/*
 * CATEGORIAS (pedaco proprio): a ordem daqui e a ordem na loja. Cada linha
 * tem o nome (grava ao sair), subir e descer, em quais lojas aparece (so
 * para quem escolhe loja; a ultima nao sai), ligar e desligar, e "Mais" com
 * o texto que o cliente le e o destaque. Apagar nao existe no servidor.
 * Comentario sem acento (catraca de i18n).
 */

export type CategoriasPlaceProps = {
  token: string | null;
  data: CardapioData;
  catalog: CatalogActions | null;
  canManageBrands: boolean;
  onShowProducts: (categoryId: string) => void;
};

export default function CategoriasPlace({ token, data, catalog, canManageBrands, onShowProducts }: CategoriasPlaceProps) {
  const { t } = useTranslation();
  const { categories, allProducts, lens } = data;
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const list = useMemo(() => orderedCategories(categories), [categories]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Enter duplo nao cria duas vezes (o segundo cairia no nome unico com um "ja existe" falso).
  const sending = useRef(false);
  // Subir/descer: as duas linhas trocam de lugar deslizando (FLIP da casa).
  useListFlip(rootRef, list.map((category) => category.id).join(","));
  const tones = useMemo(() => categoryTones(categories), [categories]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const product of allProducts) if (product.categoryId) map.set(product.categoryId, (map.get(product.categoryId) ?? 0) + 1);
    return map;
  }, [allProducts]);
  const manage = Boolean(catalog?.enabled);
  const showStores = lens.enabled && lens.brands.length > 1;
  const chooseStores = manage && canManageBrands;
  const target = (category: Category) => ({ entity: "category" as const, id: category.id, name: category.name });

  async function move(index: number, step: -1 | 1) {
    if (!catalog) return;
    // A conta e sobre a lista crua: a ordem vale para todas as lojas.
    const patches = orderPatches(data.allCategories, list, index, step);
    if (!patches.length) return;
    setOrderError(null);
    const byId = new Map(data.allCategories.map((category) => [category.id, category]));
    const moving = list[index];
    const result = await catalog.patchMany(
      patches.map((patch) => ({
        entity: "category",
        id: patch.id,
        name: byId.get(patch.id)?.name ?? "",
        before: { sortOrder: patch.before },
        after: { sortOrder: patch.sortOrder },
      })),
      { key: step < 0 ? "cardapio.history.categoryUp" : "cardapio.history.categoryDown", params: { name: moving.name } },
    );
    if (result?.failed.length)
      setOrderError(t("cardapio.categorias.orderFailed", { names: result.names, reason: result.reason ?? "" }));
  }

  async function create() {
    const name = newName.trim();
    if (!token || !catalog || name.length < 2) {
      setCreateError(t("cardapio.textShort", { count: 2 }));
      return;
    }
    if (sending.current) return;
    sending.current = true;
    setCreateError(null);
    const sortOrder = Math.max(0, ...data.allCategories.map((category) => category.sortOrder)) + 1;
    try {
      const created = await createCategory(token, {
        name,
        sortOrder,
        isActive: true,
        ...(chooseStores && lens.brands.length > 1 ? newCategoryStores(lens.activeBrandId, lens.brands) : {}),
      });
      catalog.note({ key: "cardapio.history.categoryCreated", params: { name } }, { entity: "category", id: created.id, name });
      catalog.refresh(["category"]);
      setNewName("");
      setCreating(false);
    } catch (error) {
      setCreateError(catalog.messageOf(error));
    } finally {
      sending.current = false;
    }
  }

  return (
    <div className="cdp-place cdp-cats ros-cascade" ref={rootRef}>
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.categorias.title")}</h3>
          <p>{t("cardapio.categorias.lead")}</p>
        </div>
        {manage && (
          <button type="button" className="cdp-btn is-pri" onClick={() => setCreating(true)} aria-expanded={creating}>
            <Plus aria-hidden="true" />
            {t("cardapio.categorias.new")}
          </button>
        )}
      </div>
      {orderError && (
        <p className="cdp-err" role="alert">
          {orderError}
        </p>
      )}
      <section className="cdp-card">
        {creating && (
          <div className="cdp-crow is-new">
            <div className="cdp-nmi">
              <input
                className="cdp-inp"
                type="text"
                value={newName}
                autoFocus
                placeholder={t("cardapio.categorias.newPlaceholder")}
                aria-label={t("cardapio.categorias.newLabel")}
                aria-invalid={createError ? true : undefined}
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void create();
                  if (event.key === "Escape") setCreating(false);
                }}
              />
              {createError && (
                <small className="cdp-err" role="alert">
                  {createError}
                </small>
              )}
            </div>
            <button type="button" className="cdp-btn" onClick={() => setCreating(false)}>
              {t("cardapio.categorias.cancel")}
            </button>
            <button type="button" className="cdp-btn is-pri" onClick={() => void create()}>
              {t("cardapio.categorias.add")}
            </button>
          </div>
        )}
        {list.length === 0 && !creating && <p className="cdp-empty">{t("cardapio.categorias.empty")}</p>}
        {list.map((category, index) => {
          const count = counts.get(category.id) ?? 0;
          const expanded = open === category.id;
          const stores = storesOfCategory(category, lens.brands);
          const busy = catalog?.isPending(category.id) ?? false;
          return (
            <div key={category.id} className={`cdp-crow-g cdp-tone-${tones.get(category.id) ?? 0}`} data-category={category.id} data-flip-id={category.id}>
              <div className={`cdp-crow${showStores ? " has-stores" : ""}${category.isActive ? "" : " is-off"}`}>
                <i className="cdp-cbar" aria-hidden="true" />
                <span className="cdp-ord">
                  <button
                    type="button"
                    className="cdp-btn is-icon"
                    aria-label={t("cardapio.categorias.up", { name: category.name })}
                    disabled={!manage || index === 0}
                    onClick={() => void move(index, -1)}
                  >
                    <ChevronUp aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="cdp-btn is-icon"
                    aria-label={t("cardapio.categorias.down", { name: category.name })}
                    disabled={!manage || index === list.length - 1}
                    onClick={() => void move(index, 1)}
                  >
                    <ChevronDown aria-hidden="true" />
                  </button>
                </span>
                <div className="cdp-nmi">
                  {manage && catalog ? (
                    <TextCommit
                      value={category.name}
                      label={t("cardapio.categorias.nameLabel")}
                      placeholder={t("cardapio.categorias.namePlaceholder")}
                      error={catalog.errorOf("category", category.id, "name")}
                      onCommit={(name) =>
                        catalog.patch(target(category), { name: category.name }, { name }, "name", {
                          key: "cardapio.history.categoryName",
                          params: { from: category.name, to: name },
                        })
                      }
                    />
                  ) : (
                    <b>{category.name}</b>
                  )}
                  <small>
                    {t("cardapio.produtos.count", { count })}
                    {category.isFeatured ? ` · ${t("cardapio.categorias.featuredShort")}` : ""}
                  </small>
                </div>
                {showStores && (
                  <div className="cdp-stags" role="group" aria-label={t("cardapio.categorias.storesLabel", { name: category.name })}>
                    {lens.brands.map((store) => {
                      const on = stores.includes(store.id);
                      const last = on && stores.length <= 1;
                      const storeName = store.id === MAIN_STORE_ID ? store.name || t("cardapio.store.main") : store.name;
                      return (
                        <button
                          key={store.id}
                          type="button"
                          className="cdp-stag"
                          aria-pressed={on}
                          disabled={!chooseStores || last || busy}
                          title={
                            !chooseStores
                              ? t("cardapio.categorias.storesLocked")
                              : last
                                ? t("cardapio.categorias.lastStore")
                                : t(on ? "cardapio.categorias.storeOn" : "cardapio.categorias.storeOff")
                          }
                          onClick={() => {
                            const body = toggleStore(category, store.id, lens.brands);
                            if (!body || !catalog) return;
                            void catalog.patch(target(category), storesBodyOf(category), body, "stores", {
                              key: on ? "cardapio.history.categoryStoreOff" : "cardapio.history.categoryStoreOn",
                              params: { name: category.name, store: storeName },
                            });
                          }}
                        >
                          {storeName}
                        </button>
                      );
                    })}
                  </div>
                )}
                {manage && catalog ? (
                  <Switch
                    checked={category.isActive}
                    label={t(category.isActive ? "cardapio.categorias.onLabel" : "cardapio.categorias.offLabel", {
                      name: category.name,
                    })}
                    text={t(category.isActive ? "cardapio.categorias.on" : "cardapio.categorias.off")}
                    busy={busy}
                    onChange={(isActive) =>
                      void catalog.patch(target(category), { isActive: category.isActive }, { isActive }, "active", {
                        key: isActive ? "cardapio.history.categoryOn" : "cardapio.history.categoryOff",
                        params: { name: category.name },
                      })
                    }
                  />
                ) : (
                  <span className={`cdp-state ${category.isActive ? "is-on" : "is-off"}`}>
                    {t(category.isActive ? "cardapio.categorias.on" : "cardapio.categorias.off")}
                  </span>
                )}
                <button
                  type="button"
                  className="cdp-btn"
                  aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? null : category.id)}
                >
                  {t(expanded ? "cardapio.categorias.close" : "cardapio.categorias.more")}
                </button>
              </div>
              {(catalog?.errorOf("category", category.id, "active") || catalog?.errorOf("category", category.id, "stores")) && (
                <p className="cdp-err cdp-crow-err" role="alert">
                  {catalog.errorOf("category", category.id, "active") ?? catalog.errorOf("category", category.id, "stores")}
                </p>
              )}
              {expanded && (
                <div className="cdp-crow is-more">
                  <div className="cdp-fld cdp-note">
                    <span className="cdp-lb">{t("cardapio.categorias.note", { max: PUBLIC_NOTE_MAX })}</span>
                    {manage && catalog ? (
                      <TextCommit
                        multiline
                        allowEmpty
                        className=""
                        value={category.publicNote ?? ""}
                        label={t("cardapio.categorias.note", { max: PUBLIC_NOTE_MAX })}
                        placeholder={t("cardapio.categorias.notePlaceholder")}
                        maxLength={PUBLIC_NOTE_MAX}
                        error={catalog.errorOf("category", category.id, "note")}
                        onCommit={(text) =>
                          catalog.patch(
                            target(category),
                            { publicNote: category.publicNote ?? null },
                            { publicNote: text || null },
                            "note",
                            { key: "cardapio.history.categoryNote", params: { name: category.name } },
                          )
                        }
                      />
                    ) : (
                      <p>{category.publicNote || t("cardapio.categorias.noNote")}</p>
                    )}
                  </div>
                  <div className="cdp-fld cdp-feat">
                    <span className="cdp-lb">{t("cardapio.categorias.featured")}</span>
                    {manage && catalog ? (
                      <Switch
                        checked={Boolean(category.isFeatured)}
                        label={t("cardapio.categorias.featured")}
                        text={t(category.isFeatured ? "cardapio.categorias.featuredOn" : "cardapio.categorias.featuredOff")}
                        onChange={(isFeatured) =>
                          void catalog.patch(target(category), { isFeatured: Boolean(category.isFeatured) }, { isFeatured }, "featured", {
                            key: isFeatured ? "cardapio.history.categoryFeatured" : "cardapio.history.categoryUnfeatured",
                            params: { name: category.name },
                          })
                        }
                      />
                    ) : (
                      <span className="cdp-state">
                        {t(category.isFeatured ? "cardapio.categorias.featuredOn" : "cardapio.categorias.featuredOff")}
                      </span>
                    )}
                    {count > 0 ? (
                      <button type="button" className="cdp-btn" onClick={() => onShowProducts(category.id)}>
                        {t("cardapio.categorias.showProducts", { count })}
                      </button>
                    ) : (
                      <small>{t("cardapio.categorias.noProducts")}</small>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
      <p className="cdp-note-i">{t("cardapio.categorias.rule")}</p>
    </div>
  );
}
