import { useBrandLens } from "../../lib/brand-lens";
import "./substrate.css";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronUp, FlaskConical, Plus, Save, Search, Trash2 } from "lucide-react";
import { useDeferredValue, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch, type Ingredient, type IngredientsPage, type Product, type ProductRecipe } from "../../lib/api";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import { formatInventoryMoney, formatQuantity, getInventoryErrorMessage, unitLabel } from "../inventory/inventory.utils";
import { lineTotalCents, portionDisplay, quantityFromInput, roundQuantity, smallUnitOf } from "../inventory/inventory-quantity";
import { useCatalogFormRequests } from "./catalog-form-request";
import { useMenuEditorGuard, useMenuNavigation } from "./menu-navigation";

// `quantity` e o texto digitado; `small` diz se esta em g/ml. A API sempre recebe na unidade do insumo.
type RecipeRow = { ingredientId: string; quantity: string; small?: boolean; ingredient?: Ingredient };
type RecipeDraft = { rows: RecipeRow[]; instructions: string; version: string | null };
function fromRecipe(recipe: ProductRecipe | undefined): RecipeDraft {
  return { rows: recipe?.recipe?.items.map(item => {
    const shown = portionDisplay(item.quantity, item.ingredient.unit);
    return { ingredientId: item.ingredientId, quantity: String(shown.value).replace(".", ","), small: shown.unit !== item.ingredient.unit, ingredient: item.ingredient };
  }) ?? [], instructions: recipe?.recipe?.instructions ?? "", version: recipe?.recipe?.updatedAt ?? null };
}
function rowQuantity(row: RecipeRow, unit: Ingredient["unit"] | undefined) {
  return quantityFromInput(row.quantity, unit ?? "UNIT", Boolean(row.small)).base;
}
function content(draft: RecipeDraft) {
  return JSON.stringify([draft.rows.map(row => [row.ingredientId, rowQuantity(row, row.ingredient?.unit)]), draft.instructions]);
}

export function ProductRecipePanel({ token, product, canView, canManage, expanded = false }: {
  token: string; product: Product; canView: boolean; canManage: boolean; expanded?: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const navigate = useMenuNavigation();
  const requests = useCatalogFormRequests();
  const [open, setOpen] = useState(expanded);
  const [draft, setDraft] = useState<RecipeDraft | null>(null);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const recipeQuery = useQuery({
    queryKey: ["product-recipe", product.id],
    queryFn: ({ signal }) => apiFetch<ProductRecipe>(`/products/${product.id}/recipe`, { token, signal }),
    enabled: canView,
  });
  const ingredientsQuery = useInfiniteQuery({
    queryKey: ["ingredients", "recipe-editor", deferredSearch],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => apiFetch<IngredientsPage>("/ingredients", { token, signal, query: { search: deferredSearch || undefined, page: pageParam, limit: 50, sort: "name" } }),
    getNextPageParam: last => last.page * last.limit < last.total ? last.page + 1 : undefined,
    enabled: canView && (open || expanded) && Boolean(draft),
  });
  // Na loja de uma marca, so o estoque dela e o da operacao: o servidor recusa o
  // insumo de outra marca, e a lista nao oferece o que vai ser recusado.
  const { activeBrandId } = useBrandLens();
  const stockFitsLens = (item: Ingredient) => activeBrandId === null || !item.brandId || item.brandId === activeBrandId;
  const recipe = recipeQuery.data;
  const current = fromRecipe(recipe);
  const dirty = draft !== null && content(draft) !== content(current);
  useMenuEditorGuard(dirty, saving);
  const conflict = draft !== null && draft.version !== (recipe?.recipe?.updatedAt ?? null);
  const ingredients = useMemo(() => {
    const items = new Map<string, Ingredient>();
    for (const row of draft?.rows ?? []) if (row.ingredient) items.set(row.ingredient.id, row.ingredient);
    for (const page of ingredientsQuery.data?.pages ?? []) for (const item of page.data) items.set(item.id, item);
    return [...items.values()];
  }, [draft, ingredientsQuery.data]);
  const previewCost = draft?.rows.reduce((total, row) => {
    const ingredient = ingredients.find(item => item.id === row.ingredientId);
    const quantity = rowQuantity(row, ingredient?.unit);
    return total + (ingredient && Number.isFinite(quantity) ? lineTotalCents(quantity, ingredient.averageCostCents) : 0);
  }, 0) ?? 0;
  function updateRow(index: number, patch: Partial<RecipeRow>) {
    setDraft(current => current && ({ ...current, rows: current.rows.map((row, rowIndex) => rowIndex === index ? { ...row, ...patch } : row) }));
  }
  async function save() {
    if (!draft || !canManage || busy.current || conflict || !recipeQuery.isSuccess || recipeQuery.isError || authenticationTransitionPending() || requests.current.signal.aborted) return;
    const items = draft.rows.map(row => ({ ingredientId: row.ingredientId, quantity: rowQuantity(row, (ingredients.find(item => item.id === row.ingredientId) ?? row.ingredient)?.unit) }));
    setFailed(true);
    if (items.some(item => !item.ingredientId || !Number.isFinite(item.quantity) || item.quantity <= 0)) { setMessage(t("menu.recipe.errors.reviewItems")); return; }
    if (new Set(items.map(item => item.ingredientId)).size !== items.length) { setMessage(t("menu.recipe.errors.duplicateIngredient")); return; }
    busy.current = true;
    setSaving(true);
    setMessage(null);
    const signal = requests.current.signal;
    try {
      const saved = await apiFetch<ProductRecipe>(`/products/${product.id}/recipe`, { token, method: "PUT", body: { instructions: draft.instructions.trim() || null, items }, signal });
      if (signal.aborted) return;
      queryClient.setQueryData(["product-recipe", product.id], saved);
      setDraft(null);
      setFailed(false);
      setMessage(t("menu.recipe.updated"));
      await Promise.all(["products", "ingredients", "stock-movements", "report", "operational-alerts", "operational-alerts-summary"].map(key => queryClient.invalidateQueries({ queryKey: [key] })));
    } catch (error) { if (!signal.aborted) { setFailed(true); setMessage(getInventoryErrorMessage(error)); } }
    finally { busy.current = false; if (!signal.aborted) setSaving(false); }
  }
  if (!canView) return null;
  return <section className={`product-recipe-panel ${expanded ? "is-expanded" : ""} ${draft ? "is-editing" : ""}`}>
    <button type="button" className="product-recipe-summary" aria-expanded={open || expanded} onClick={() => { if (!expanded) setOpen(current => !current); }}>
      <span className="product-recipe-icon"><FlaskConical size={16} /></span>
      <span><strong>{t("menu.recipe.title")}</strong><small>{recipeQuery.isLoading ? t("menu.recipe.calculating") : recipe?.recipe ? t("menu.recipe.ingredientCount", { count: recipe.recipe.items.length }) : t("menu.recipe.noComposition")}</small></span>
      <span className="product-recipe-cost"><strong>{formatInventoryMoney(recipe?.effectiveCostCents ?? product.costCents)}</strong><small>{recipe?.marginPercent == null ? t("menu.recipe.marginUnavailable") : t("menu.recipe.marginPercent", { percent: recipe.marginPercent })}</small></span>
      {!expanded && (open ? <ChevronUp size={15} /> : <ChevronDown size={15} />)}
    </button>
    {(open || expanded) && <div className="product-recipe-content">
      {recipeQuery.isError && <div className="menu-form-error" role="alert">{t("menu.editor.recipeLoadFailed")}<button type="button" className="mw-btn" onClick={() => void recipeQuery.refetch()}>{t("menu.editor.retry")}</button></div>}
      {draft ? <>
        <div className="recipe-editor-fields">
        <div className="recipe-editor-head"><span>{t("menu.recipe.compositionHead")}</span><strong>{formatInventoryMoney(previewCost)}</strong></div>
        <label className="mw-search"><Search size={15} aria-hidden="true" /><input type="search" aria-label={t("menu.editor.searchIngredients")} placeholder={t("menu.editor.searchIngredients")} value={search} onChange={event => setSearch(event.target.value)} /></label>
        {ingredientsQuery.isError && <div className="menu-form-error" role="alert">{t("menu.editor.ingredientsLoadFailed")}<button type="button" className="mw-btn" onClick={() => void ingredientsQuery.refetch()}>{t("menu.editor.retry")}</button></div>}
        {ingredientsQuery.isFetching && <p role="status" className="mw-muted">{t("menu.editor.loading")}</p>}
        <div className="recipe-editor-rows">{draft.rows.map((row, index) => {
          const ingredient = ingredients.find(item => item.id === row.ingredientId);
          const smallUnit = ingredient ? smallUnitOf(ingredient.unit) : null;
          const typed = ingredient ? quantityFromInput(row.quantity, ingredient.unit, Boolean(row.small)) : null;
          return <div className="recipe-editor-row" key={index}>
            <select value={row.ingredientId} disabled={saving || !canManage} aria-label={t("menu.editor.ingredientRow", { row: index + 1 })} onChange={event => updateRow(index, { ingredientId: event.target.value, small: false, ingredient: ingredients.find(item => item.id === event.target.value) })}>
              <option value="">{t("menu.recipe.ingredientOption")}</option>
              {ingredients.filter(item => item.id === row.ingredientId || (item.isActive && stockFitsLens(item))).map(item => <option key={item.id} value={item.id}>{item.name}{item.brand ? ` · ${item.brand.name}` : ""}{!item.isActive ? t("menu.productForm.inactiveSuffix") : ""}</option>)}
            </select>
            <input type="text" inputMode="decimal" value={row.quantity} disabled={saving || !canManage} onChange={event => updateRow(index, { quantity: event.target.value })} aria-label={t("menu.recipe.quantityAria")} />
            {ingredient && smallUnit ? <button type="button" className="recipe-unit-toggle" disabled={saving || !canManage} aria-label={t("menu.recipe.switchUnit")} onClick={() => {
              const base = rowQuantity(row, ingredient.unit);
              const nextSmall = !row.small;
              updateRow(index, { small: nextSmall, ...(Number.isFinite(base) ? { quantity: String(roundQuantity(nextSmall ? base * 1000 : base)).replace(".", ",") } : {}) });
            }}>{unitLabel[row.small ? smallUnit : ingredient.unit]}</button> : <span>{ingredient ? unitLabel[ingredient.unit] : "—"}</span>}
            <button type="button" disabled={saving || !canManage} aria-label={t("menu.recipe.removeIngredient")} onClick={() => setDraft(current => current && ({ ...current, rows: current.rows.filter((_, rowIndex) => rowIndex !== index) }))}><Trash2 size={15} /></button>
            {typed?.rounded && ingredient && <small className="recipe-row-note">{t("menu.recipe.roundedTo", { quantity: formatQuantity(typed.base, ingredient.unit) })}</small>}
          </div>;
        })}</div>
        {ingredientsQuery.hasNextPage && <button type="button" className="mw-btn" disabled={ingredientsQuery.isFetchingNextPage} onClick={() => void ingredientsQuery.fetchNextPage()}>{t("menu.editor.moreIngredients")}</button>}
        {!ingredientsQuery.isPending && !ingredientsQuery.isError && ingredientsQuery.data?.pages.every(page => page.data.length === 0) && <p role="status" className="mw-muted">{t("menu.editor.noIngredients")}</p>}
        <button type="button" className="recipe-add-row" disabled={saving || !canManage} onClick={() => setDraft(current => current && ({ ...current, rows: [...current.rows, { ingredientId: "", quantity: "1" }] }))}><Plus size={14} />{t("menu.recipe.addIngredient")}</button>
        <label className="recipe-instructions">{t("menu.recipe.instructions")}<textarea rows={3} value={draft.instructions} disabled={saving || !canManage} onChange={event => setDraft(current => current && ({ ...current, instructions: event.target.value }))} placeholder={t("menu.recipe.instructionsPlaceholder")} /></label>
        {conflict && <p role="alert" className="menu-form-warning">{t("menu.editor.recipeChanged")}</p>}
        </div>
        <div className="recipe-editor-actions"><button type="button" disabled={saving} onClick={() => navigate(() => { setDraft(null); setMessage(null); })}>{t("menu.common.cancel")}</button><button type="button" className="is-primary" disabled={saving || !canManage || conflict || !recipeQuery.isSuccess || recipeQuery.isError} onClick={() => void save()}><Save size={14} />{saving ? t("menu.common.saving") : t("menu.recipe.save")}</button></div>
      </> : <>
        {recipe?.recipe?.items.length ? <ul className="recipe-items">{recipe.recipe.items.map(item => <li key={item.id}><span><strong>{item.ingredient.name}</strong><small>{(() => { const shown = portionDisplay(item.quantity, item.ingredient.unit); return formatQuantity(shown.value, shown.unit); })()}</small></span><strong>{formatInventoryMoney(item.lineCostCents)}</strong></li>)}</ul> : !recipeQuery.isLoading && !recipeQuery.isError && <p className="recipe-empty">{t("menu.recipe.emptyHint")}</p>}
        {recipe?.recipe?.instructions && <p className="recipe-notes">{recipe.recipe.instructions}</p>}
        {canManage && <button type="button" className="recipe-edit-button" disabled={!recipeQuery.isSuccess || recipeQuery.isError} onClick={() => { setDraft(fromRecipe(recipe)); setMessage(null); }}>{t("menu.recipe.edit")}</button>}
      </>}
      {message && <div className="recipe-message" role={failed ? "alert" : "status"}>{message}</div>}
    </div>}
  </section>;
}
