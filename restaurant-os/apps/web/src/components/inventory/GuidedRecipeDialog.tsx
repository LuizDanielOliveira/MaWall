import { useBrandLens } from "../../lib/brand-lens";
import { DialogSurface } from "../../ui/dialog-presence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CookingPot,
  PackageOpen,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type Ingredient } from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";
import { loadInventoryCatalog } from "./inventory-catalog";
import {
  MIN_QUANTITY,
  lineTotalCents,
  quantityFromInput,
  salesPossible,
  smallUnitOf,
} from "./inventory-quantity";
import {
  formatQuantity,
  getInventoryErrorMessage,
  unitLabel,
} from "./inventory.utils";

/**
 * Cadastro guiado da ficha técnica.
 *
 * Nasce da pergunta que o diagnóstico deixa aberta: "este produto não baixa
 * estoque — e agora?". Um formulário de ficha técnica completo responde isso
 * pedindo tudo de uma vez; este pergunta o essencial e nada além, na ordem em
 * que quem está no balcão consegue responder.
 *
 * Quatro decisões a explicar:
 *
 * 1. A PRIMEIRA PERGUNTA É SE CONSOME INSUMO. Existe produto que legitimamente
 *    não baixa estoque — refrigerante em lata comprado pronto, couvert. Sem
 *    essa saída, o operador é empurrado a inventar uma ficha falsa só para o
 *    diagnóstico parar de reclamar, e aí o dado fica pior do que estava.
 *
 * 2. QUANTIDADE POR UMA UNIDADE VENDIDA. É a única leitura que não depende de
 *    quanto o produto vende, e é como a baixa é calculada de verdade
 *    (quantidade da receita × quantidade do item no pedido).
 *
 * 3. NÃO SALVA FICHA VAZIA. Uma ficha criada sem itens não baixa nada e ainda
 *    esconde o produto do diagnóstico, que passaria a considerá-lo resolvido.
 *    É o pior desfecho possível: o problema continua e o aviso desaparece.
 *
 * 4. FALA EM GRAMAS. Quem monta o prato pensa em 30 g de presunto, e 0,03 kg
 *    confunde. A tela abre em g ou ml para insumo em kg ou litro e converte na
 *    hora de gravar, para a baixa nunca errar por mil.
 */
type RecipeLine = { ingredientId: string; quantity: string; small: boolean };

function presetsFor(unit: Ingredient["unit"]) {
  if (smallUnitOf(unit) || unit === "G" || unit === "ML") {
    return [10, 30, 50, 100];
  }
  return [1, 2];
}

export function GuidedRecipeDialog({
  token,
  product,
  onClose,
  trackSave,
}: {
  token: string | null;
  product: { productId: string; name: string; channels: string[] };
  onClose: () => void;
  /**
   * Optional: wraps the save so the host screen knows it is running (the
   * Cardapio seal says "Saving..." and its exit waits for it). Without it,
   * the save runs as before.
   */
  trackSave?: <T>(work: () => Promise<T>) => Promise<T>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [consumes, setConsumes] = useState<boolean | null>(null);
  const [lines, setLines] = useState<RecipeLine[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const focusNext = useRef<string | null>(null);
  const [linePage, setLinePage] = useState(1);

  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "guided-recipe"],
    queryFn: ({ signal }) =>
      loadInventoryCatalog(
        (page) =>
          api.ingredients(token as string, { page, limit: 200, sort: "name" }),
        signal,
      ),
    enabled: Boolean(token) && consumes === true,
  });
  // Na loja de uma marca, so o estoque dela e o da operacao: o servidor recusa o
  // insumo de outra marca, e a prateleira nao oferece o que vai ser recusado.
  const { activeBrandId } = useBrandLens();
  const ingredients = useMemo(
    () =>
      (ingredientsQuery.data?.data ?? []).filter(
        (item) =>
          item.isActive &&
          (activeBrandId === null ||
            !item.brandId ||
            item.brandId === activeBrandId),
      ),
    [ingredientsQuery.data, activeBrandId],
  );
  const byId = useMemo(
    () => new Map(ingredients.map((item) => [item.id, item])),
    [ingredients],
  );

  const computed = lines.flatMap((line) => {
    const ingredient = byId.get(line.ingredientId);
    if (!ingredient) return [];
    const parsed = quantityFromInput(line.quantity, ingredient.unit, line.small);
    return [{ line, ingredient, parsed, valid: parsed.base >= MIN_QUANTITY }];
  });
  const canSave = computed.length > 0 && computed.every((item) => item.valid);
  const totalCents = computed.reduce(
    (sum, item) =>
      sum +
      (item.valid
        ? lineTotalCents(item.parsed.base, item.ingredient.averageCostCents)
        : 0),
    0,
  );
  const limiter = computed
    .filter((item) => item.valid)
    .map((item) => ({
      name: item.ingredient.name,
      sales: salesPossible(item.ingredient.currentStock, item.parsed.base),
    }))
    .sort((left, right) => left.sales - right.sales)[0];

  const linesPerPage = 3;
  const linePages = Math.max(1, Math.ceil(computed.length / linesPerPage));
  const lineCurrent = Math.min(linePage, linePages);
  const term = search.trim().toLocaleLowerCase();
  const shelf = ingredients
    .filter(
      (item) =>
        !lines.some((line) => line.ingredientId === item.id) &&
        (!term || item.name.toLocaleLowerCase().includes(term)),
    )
    .slice(0, 10);

  function addIngredient(ingredient: Ingredient) {
    focusNext.current = ingredient.id;
    setLines((previous) => [
      ...previous,
      {
        ingredientId: ingredient.id,
        quantity: "",
        small: Boolean(smallUnitOf(ingredient.unit)),
      },
    ]);
    setSearch("");
    setLinePage(Math.ceil((lines.length + 1) / linesPerPage));
  }
  function updateLine(ingredientId: string, patch: Partial<RecipeLine>) {
    setLines((previous) =>
      previous.map((line) =>
        line.ingredientId === ingredientId ? { ...line, ...patch } : line,
      ),
    );
  }

  const save = useMutation({
    mutationFn: () => {
      const work = () =>
        api.updateProductRecipe(token as string, product.productId, {
          items: computed.map((item) => ({
            ingredientId: item.ingredient.id,
            quantity: item.parsed.base,
          })),
        });
      return trackSave ? trackSave(work) : work();
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["menu-stock-diagnosis"] });
      void queryClient.invalidateQueries({ queryKey: ["product-recipe"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      void queryClient.invalidateQueries({ queryKey: ["ingredients"] });
      void queryClient.invalidateQueries({ queryKey: ["ingredient-detail"] });
      onClose();
    },
    onError: (cause) => setError(getInventoryErrorMessage(cause)),
  });

  return (
    <DialogSurface as="div" className="grd" role="dialog" aria-modal="true" aria-labelledby="grd-title">
      <div className="grd__card">
        <header className="grd__head">
          <div>
            <span>{t("inventory.guidedRecipe.kicker")}</span>
            <h3 id="grd-title">{product.name}</h3>
          </div>
          <button onClick={onClose} aria-label={t("inventory.guidedRecipe.close")}>
            <X size={18} />
          </button>
        </header>
        <span className="grd__progress" aria-hidden="true">
          <i style={{ transform: `scaleX(${consumes === true ? 1 : 0.5})` }} />
        </span>

        {product.channels.length > 0 ? (
          <p className="grd__channel-warn">
            {t("inventory.guidedRecipe.channelWarn", {
              channels: product.channels.join(", "),
            })}
          </p>
        ) : null}

        {consumes === null ? (
          <section className="grd__step" key="ask">
            <p className="grd__question">{t("inventory.guidedRecipe.question")}</p>
            <div className="grd__options">
              <button className="grd__option" onClick={() => setConsumes(true)}>
                <CookingPot size={22} />
                <strong>{t("inventory.guidedRecipe.yes")}</strong>
                <small>{t("inventory.guidedRecipe.yesHint")}</small>
              </button>
              <button className="grd__option" onClick={() => setConsumes(false)}>
                <PackageOpen size={22} />
                <strong>{t("inventory.guidedRecipe.no")}</strong>
                <small>{t("inventory.guidedRecipe.noHint")}</small>
              </button>
            </div>
          </section>
        ) : consumes === false ? (
          <section className="grd__step" key="none">
            {/* Não escreve nada: não existe hoje como marcar "não rastreado de
                propósito", e inventar uma ficha vazia para calar o aviso
                deixaria o dado pior do que está. Dizer isso é mais honesto que
                fingir que salvou. */}
            <p className="grd__question">{t("inventory.guidedRecipe.nothingTitle")}</p>
            <p className="grd__note">{t("inventory.guidedRecipe.nothingBody")}</p>
            <div className="grd__choices">
              <button className="grd__btn" onClick={() => setConsumes(null)}>
                {t("inventory.guidedRecipe.back")}
              </button>
              <button className="grd__btn is-primary" onClick={onClose}>
                {t("inventory.guidedRecipe.understood")}
              </button>
            </div>
          </section>
        ) : (
          <section className="grd__step" key="recipe">
            <p className="grd__question">
              {t("inventory.guidedRecipe.quantityQuestion")}
            </p>

            {computed.length > 0 && (
              <ul className="grd__lines">
                {computed.slice((lineCurrent - 1) * linesPerPage, lineCurrent * linesPerPage).map(({ line, ingredient, parsed, valid }) => {
                  const small = smallUnitOf(ingredient.unit);
                  const shownUnit = line.small && small ? small : ingredient.unit;
                  return (
                    <li key={line.ingredientId} className="grd__line">
                      <div className="grd__line-head">
                        <strong>{ingredient.name}</strong>
                        <button
                          className="grd__remove"
                          onClick={() =>
                            setLines((previous) =>
                              previous.filter(
                                (item) =>
                                  item.ingredientId !== line.ingredientId,
                              ),
                            )
                          }
                          aria-label={t("inventory.guidedRecipe.removeAria", {
                            name: ingredient.name,
                          })}
                        >
                          <X size={16} />
                        </button>
                      </div>
                      <div className="grd__amount">
                        <input
                          ref={(element) => {
                            if (
                              element &&
                              focusNext.current === line.ingredientId
                            ) {
                              focusNext.current = null;
                              element.focus();
                            }
                          }}
                          inputMode="decimal"
                          autoComplete="off"
                          value={line.quantity}
                          placeholder="0"
                          onChange={(event) =>
                            updateLine(line.ingredientId, {
                              quantity: event.target.value,
                            })
                          }
                          aria-label={t("inventory.guidedRecipe.quantityAria", {
                            name: ingredient.name,
                          })}
                        />
                        {small ? (
                          <div
                            className="grd__unit-toggle"
                            role="group"
                            aria-label={t("inventory.guidedRecipe.unitAria")}
                          >
                            {[true, false].map((isSmall) => (
                              <button
                                key={String(isSmall)}
                                className={
                                  line.small === isSmall ? "is-active" : ""
                                }
                                aria-pressed={line.small === isSmall}
                                onClick={() =>
                                  updateLine(line.ingredientId, {
                                    small: isSmall,
                                  })
                                }
                              >
                                {unitLabel[isSmall ? small : ingredient.unit]}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <b className="grd__unit">
                            {unitLabel[ingredient.unit]}
                          </b>
                        )}
                      </div>
                      <div className="grd__presets">
                        {presetsFor(ingredient.unit).map((value) => (
                          <button
                            key={value}
                            onClick={() =>
                              updateLine(line.ingredientId, {
                                quantity: String(value),
                                small: Boolean(small),
                              })
                            }
                          >
                            {formatQuantity(value, small ?? ingredient.unit)}
                          </button>
                        ))}
                      </div>
                      <small className="grd__line-note">
                        {!line.quantity.trim()
                          ? t("inventory.guidedRecipe.lineHint", {
                              unit: unitLabel[shownUnit],
                            })
                          : !valid
                            ? t("inventory.guidedRecipe.lineInvalid")
                            : t(
                                parsed.rounded
                                  ? "inventory.guidedRecipe.lineRounded"
                                  : "inventory.guidedRecipe.lineCost",
                                {
                                  quantity: formatQuantity(
                                    parsed.base,
                                    ingredient.unit,
                                  ),
                                  amount: formatCurrency(
                                    lineTotalCents(
                                      parsed.base,
                                      ingredient.averageCostCents,
                                    ),
                                  ),
                                },
                              )}
                      </small>
                    </li>
                  );
                })}
              </ul>
            )}
            {linePages > 1 && (
              <div className="inv2-pager">
                <button
                  aria-label={t("inventory.workspace.previous")}
                  disabled={lineCurrent <= 1}
                  onClick={() => setLinePage(lineCurrent - 1)}
                >
                  ‹
                </button>
                <span>{t("inventory.workspace.page", { page: lineCurrent, pages: linePages })}</span>
                <button
                  aria-label={t("inventory.workspace.next")}
                  disabled={lineCurrent >= linePages}
                  onClick={() => setLinePage(lineCurrent + 1)}
                >
                  ›
                </button>
              </div>
            )}

            <div className="grd__shelf">
              <label className="grd__search">
                <Search size={15} />
                <input
                  value={search}
                  placeholder={t("inventory.guidedRecipe.searchPlaceholder")}
                  aria-label={t("inventory.guidedRecipe.searchPlaceholder")}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              {ingredientsQuery.isLoading ? (
                <p className="grd__note" role="status">
                  {t("inventory.guidedRecipe.loading")}
                </p>
              ) : ingredientsQuery.isError ? (
                <p className="grd__error" role="alert">
                  {t("inventory.guidedRecipe.loadFailed")}{" "}
                  <button
                    className="grd__add"
                    onClick={() => void ingredientsQuery.refetch()}
                  >
                    {t("inventory.guidedRecipe.retry")}
                  </button>
                </p>
              ) : ingredients.length === 0 ? (
                <p className="grd__note">
                  {t("inventory.guidedRecipe.noIngredients")}
                </p>
              ) : shelf.length === 0 ? (
                <p className="grd__note">
                  {t("inventory.guidedRecipe.noMatch")}
                </p>
              ) : (
                <div className="grd__chips">
                  {shelf.map((ingredient) => (
                    <button
                      key={ingredient.id}
                      className="grd__add"
                      onClick={() => addIngredient(ingredient)}
                    >
                      <Plus size={14} /> {ingredient.name}
                      {ingredient.brand ? ` · ${ingredient.brand.name}` : ""}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {canSave && (
              <div className="grd__summary" aria-live="polite">
                <div>
                  <small>{t("inventory.guidedRecipe.dishCost")}</small>
                  <strong>{formatCurrency(totalCents)}</strong>
                </div>
                {limiter && (
                  <div>
                    <small>
                      {t("inventory.guidedRecipe.salesToday", {
                        name: limiter.name,
                      })}
                    </small>
                    <strong>
                      {t("inventory.guidedRecipe.salesCount", {
                        count: limiter.sales,
                      })}
                    </strong>
                  </div>
                )}
              </div>
            )}

            {error ? (
              <p className="grd__error" role="alert">
                {error}
              </p>
            ) : null}

            <div className="grd__choices">
              <button className="grd__btn" onClick={() => setConsumes(null)}>
                {t("inventory.guidedRecipe.back")}
              </button>
              <button
                className="grd__btn is-primary"
                // Ficha vazia não salva: ela não baixaria nada e ainda tiraria
                // o produto do diagnóstico, apagando o aviso sem resolver.
                disabled={!canSave || save.isPending}
                onClick={() => {
                  setError(null);
                  save.mutate();
                }}
              >
                {save.isPending ? (
                  t("inventory.guidedRecipe.saving")
                ) : (
                  <>
                    <Check size={15} /> {t("inventory.guidedRecipe.save")}
                  </>
                )}
              </button>
            </div>
          </section>
        )}
      </div>
    </DialogSurface>
  );
}
