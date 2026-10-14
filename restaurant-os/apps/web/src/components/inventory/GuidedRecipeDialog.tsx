import { DialogSurface } from "../../ui/dialog-presence";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";

/**
 * Cadastro guiado da ficha técnica.
 *
 * Nasce da pergunta que o diagnóstico deixa aberta: "este produto não baixa
 * estoque — e agora?". Um formulário de ficha técnica completo responde isso
 * pedindo tudo de uma vez; este pergunta o essencial e nada além, na ordem em
 * que quem está no balcão consegue responder.
 *
 * Três decisões que valem explicar:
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
 */
export function GuidedRecipeDialog({
  token,
  product,
  onClose,
}: {
  token: string | null;
  product: { productId: string; name: string; channels: string[] };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [consumes, setConsumes] = useState<boolean | null>(null);
  const [lines, setLines] = useState<
    Array<{ ingredientId: string; quantity: string }>
  >([{ ingredientId: "", quantity: "" }]);
  const [error, setError] = useState<string | null>(null);

  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "guided-recipe"],
    queryFn: () => api.ingredients(token as string, { limit: 200 }),
    enabled: Boolean(token) && consumes === true,
  });
  const ingredients = ingredientsQuery.data?.data ?? [];
  const byId = useMemo(
    () => new Map(ingredients.map((item) => [item.id, item])),
    [ingredients],
  );

  const filled = lines.filter(
    (line) => line.ingredientId && Number(line.quantity) > 0,
  );
  // Insumo repetido somaria duas linhas para o mesmo saldo; o backend tem
  // unicidade por (receita, insumo) e recusaria — melhor barrar antes.
  const duplicated =
    new Set(filled.map((line) => line.ingredientId)).size !== filled.length;

  const save = useMutation({
    mutationFn: () =>
      api.updateProductRecipe(token as string, product.productId, {
        items: filled.map((line) => ({
          ingredientId: line.ingredientId,
          quantity: Number(line.quantity),
        })),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["menu-stock-diagnosis"] });
      void queryClient.invalidateQueries({ queryKey: ["product-recipe"] });
      void queryClient.invalidateQueries({ queryKey: ["products"] });
      onClose();
    },
    onError: () => setError(t("inventory.guidedRecipe.saveFailed")),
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

        {product.channels.length > 0 ? (
          <p className="grd__channel-warn">
            {t("inventory.guidedRecipe.channelWarn", {
              channels: product.channels.join(", "),
            })}
          </p>
        ) : null}

        {consumes === null ? (
          <section className="grd__step">
            <p className="grd__question">{t("inventory.guidedRecipe.question")}</p>
            <div className="grd__choices">
              <button className="grd__btn is-primary" onClick={() => setConsumes(true)}>
                {t("inventory.guidedRecipe.yes")}
              </button>
              <button className="grd__btn" onClick={() => setConsumes(false)}>
                {t("inventory.guidedRecipe.no")}
              </button>
            </div>
          </section>
        ) : consumes === false ? (
          <section className="grd__step">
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
          <section className="grd__step">
            <p className="grd__question">
              {t("inventory.guidedRecipe.quantityQuestion")}
            </p>

            <ul className="grd__lines">
              {lines.map((line, index) => {
                const ingredient = byId.get(line.ingredientId);
                return (
                  <li key={index}>
                    <select
                      value={line.ingredientId}
                      onChange={(event) =>
                        setLines((previous) =>
                          previous.map((item, at) =>
                            at === index
                              ? { ...item, ingredientId: event.target.value }
                              : item,
                          ),
                        )
                      }
                      aria-label={t("inventory.guidedRecipe.ingredientAria", {
                        index: index + 1,
                      })}
                    >
                      <option value="">
                        {t("inventory.guidedRecipe.pickIngredient")}
                      </option>
                      {ingredients.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min="0"
                      step="0.001"
                      inputMode="decimal"
                      value={line.quantity}
                      placeholder="0"
                      onChange={(event) =>
                        setLines((previous) =>
                          previous.map((item, at) =>
                            at === index
                              ? { ...item, quantity: event.target.value }
                              : item,
                          ),
                        )
                      }
                      aria-label={t("inventory.guidedRecipe.quantityAria", {
                        index: index + 1,
                      })}
                    />
                    {/* A unidade vem do insumo, não é escolhida aqui: deixar o
                        operador digitar "g" para um insumo cadastrado em "kg"
                        erraria a baixa por mil. */}
                    <span className="grd__unit">{ingredient?.unit ?? "—"}</span>
                    {lines.length > 1 ? (
                      <button
                        className="grd__remove"
                        onClick={() =>
                          setLines((previous) =>
                            previous.filter((_, at) => at !== index),
                          )
                        }
                        aria-label={t("inventory.guidedRecipe.removeAria", {
                          index: index + 1,
                        })}
                      >
                        <X size={14} />
                      </button>
                    ) : null}
                  </li>
                );
              })}
            </ul>

            <button
              className="grd__add"
              onClick={() =>
                setLines((previous) => [
                  ...previous,
                  { ingredientId: "", quantity: "" },
                ])
              }
            >
              <Plus size={14} /> {t("inventory.guidedRecipe.addLine")}
            </button>

            {duplicated ? (
              <p className="grd__error" role="alert">
                {t("inventory.guidedRecipe.duplicated")}
              </p>
            ) : null}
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
                disabled={
                  filled.length === 0 || duplicated || save.isPending
                }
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
