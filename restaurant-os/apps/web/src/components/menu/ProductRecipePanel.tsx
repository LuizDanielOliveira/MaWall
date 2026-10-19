import "./substrate.css";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type Product } from "../../lib/api";
import {
  formatInventoryMoney,
  getInventoryErrorMessage,
  unitLabel,
} from "../inventory/inventory.utils";

type RecipeRow = {
  ingredientId: string;
  quantity: string;
};

export function ProductRecipePanel({
  token,
  product,
  canView,
  canManage,
}: {
  token: string;
  product: Product;
  canView: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<RecipeRow[]>([]);
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const recipeQuery = useQuery({
    queryKey: ["product-recipe", product.id],
    queryFn: () => api.productRecipe(token, product.id),
    enabled: canView,
  });
  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "recipe-editor"],
    queryFn: () => api.ingredients(token, { limit: 200 }),
    enabled: canView && open,
  });
  const ingredients = ingredientsQuery.data?.data ?? [];
  const recipe = recipeQuery.data;

  useEffect(() => {
    setRows(
      recipe?.recipe?.items.map((item) => ({
        ingredientId: item.ingredientId,
        quantity: String(item.quantity),
      })) ?? [],
    );
    setInstructions(recipe?.recipe?.instructions ?? "");
    setEditing(false);
  }, [recipe, product.id]);

  const previewCost = useMemo(
    () =>
      rows.reduce((total, row) => {
        const ingredient = ingredients.find(
          (item) => item.id === row.ingredientId,
        );
        const quantity = Number(row.quantity.replace(",", "."));
        return (
          total +
          (ingredient && Number.isFinite(quantity)
            ? Math.round(quantity * ingredient.averageCostCents)
            : 0)
        );
      }, 0),
    [ingredients, rows],
  );

  function updateRow(index: number, patch: Partial<RecipeRow>) {
    setRows((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, ...patch } : row,
      ),
    );
  }

  async function save() {
    const items = rows.map((row) => ({
      ingredientId: row.ingredientId,
      quantity: Number(row.quantity.replace(",", ".")),
    }));
    if (
      items.some(
        (item) =>
          !item.ingredientId ||
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0,
      )
    ) {
      setMessage(t("menu.recipe.errors.reviewItems"));
      return;
    }
    if (new Set(items.map((item) => item.ingredientId)).size !== items.length) {
      setMessage(t("menu.recipe.errors.duplicateIngredient"));
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      await api.updateProductRecipe(token, product.id, {
        instructions: instructions.trim() || null,
        items,
      });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["product-recipe", product.id],
        }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
        queryClient.invalidateQueries({ queryKey: ["ingredients"] }),
        queryClient.invalidateQueries({ queryKey: ["stock-movements"] }),
        queryClient.invalidateQueries({ queryKey: ["report"] }),
        queryClient.invalidateQueries({ queryKey: ["operational-alerts"] }),
        queryClient.invalidateQueries({
          queryKey: ["operational-alerts-summary"],
        }),
      ]);
      setEditing(false);
      setMessage(t("menu.recipe.updated"));
    } catch (error) {
      setMessage(getInventoryErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (!canView) return null;

  return (
    <section className="product-recipe-panel">
      <button
        type="button"
        className="product-recipe-summary"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="product-recipe-icon">
          <FlaskConical size={16} />
        </span>
        <span>
          <strong>{t("menu.recipe.title")}</strong>
          <small>
            {recipeQuery.isLoading
              ? t("menu.recipe.calculating")
              : recipe?.recipe
                ? t("menu.recipe.ingredientCount", {
                    count: recipe.recipe.items.length,
                  })
                : t("menu.recipe.noComposition")}
          </small>
        </span>
        <span className="product-recipe-cost">
          <strong>
            {formatInventoryMoney(
              recipe?.effectiveCostCents ?? product.costCents,
            )}
          </strong>
          <small>
            {recipe?.marginPercent == null
              ? t("menu.recipe.marginUnavailable")
              : t("menu.recipe.marginPercent", {
                  percent: recipe.marginPercent,
                })}
          </small>
        </span>
        {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>

      {open && (
        <div className="product-recipe-content">
          {editing ? (
            <>
              <div className="recipe-editor-head">
                <span>{t("menu.recipe.compositionHead")}</span>
                <strong>{formatInventoryMoney(previewCost)}</strong>
              </div>
              <div className="recipe-editor-rows">
                {rows.map((row, index) => {
                  const ingredient = ingredients.find(
                    (item) => item.id === row.ingredientId,
                  );
                  return (
                    <div className="recipe-editor-row" key={index}>
                      <select
                        value={row.ingredientId}
                        onChange={(event) =>
                          updateRow(index, {
                            ingredientId: event.target.value,
                          })
                        }
                      >
                        <option value="">
                          {t("menu.recipe.ingredientOption")}
                        </option>
                        {ingredients
                          .filter((item) => item.isActive)
                          .map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                      </select>
                      <input
                        type="number"
                        min="0.001"
                        step="0.001"
                        value={row.quantity}
                        onChange={(event) =>
                          updateRow(index, { quantity: event.target.value })
                        }
                        aria-label={t("menu.recipe.quantityAria")}
                      />
                      <span>
                        {ingredient ? unitLabel[ingredient.unit] : "un"}
                      </span>
                      <button
                        type="button"
                        title={t("menu.recipe.removeIngredient")}
                        aria-label={t("menu.recipe.removeIngredient")}
                        onClick={() =>
                          setRows((current) =>
                            current.filter((_, rowIndex) => rowIndex !== index),
                          )
                        }
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
              <button
                type="button"
                className="recipe-add-row"
                onClick={() =>
                  setRows((current) => [
                    ...current,
                    { ingredientId: "", quantity: "1" },
                  ])
                }
              >
                <Plus size={14} />
                {t("menu.recipe.addIngredient")}
              </button>
              <label className="recipe-instructions">
                {t("menu.recipe.instructions")}
                <textarea
                  rows={3}
                  value={instructions}
                  onChange={(event) => setInstructions(event.target.value)}
                  placeholder={t("menu.recipe.instructionsPlaceholder")}
                />
              </label>
              <div className="recipe-editor-actions">
                <button
                  type="button"
                  onClick={() => {
                    setRows(
                      recipe?.recipe?.items.map((item) => ({
                        ingredientId: item.ingredientId,
                        quantity: String(item.quantity),
                      })) ?? [],
                    );
                    setInstructions(recipe?.recipe?.instructions ?? "");
                    setEditing(false);
                  }}
                >
                  {t("menu.common.cancel")}
                </button>
                <button
                  type="button"
                  className="is-primary"
                  disabled={saving}
                  onClick={() => void save()}
                >
                  <Save size={14} />
                  {saving ? t("menu.common.saving") : t("menu.recipe.save")}
                </button>
              </div>
            </>
          ) : (
            <>
              {recipe?.recipe?.items.length ? (
                <ul className="recipe-items">
                  {recipe.recipe.items.map((item) => (
                    <li key={item.id}>
                      <span>
                        <strong>{item.ingredient.name}</strong>
                        <small>
                          {item.quantity} {unitLabel[item.ingredient.unit]}
                        </small>
                      </span>
                      <strong>
                        {formatInventoryMoney(item.lineCostCents)}
                      </strong>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="recipe-empty">{t("menu.recipe.emptyHint")}</p>
              )}
              {recipe?.recipe?.instructions && (
                <p className="recipe-notes">{recipe.recipe.instructions}</p>
              )}
              {canManage && (
                <button
                  type="button"
                  className="recipe-edit-button"
                  onClick={() => setEditing(true)}
                >
                  {t("menu.recipe.edit")}
                </button>
              )}
            </>
          )}
          {message && <div className="recipe-message">{message}</div>}
        </div>
      )}
    </section>
  );
}
