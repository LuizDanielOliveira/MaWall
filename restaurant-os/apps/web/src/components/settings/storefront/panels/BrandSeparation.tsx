import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Split } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { StorefrontBrand } from "../../../../lib/api";
import {
  storefrontAdminApi as api,
  type BrandStockStart,
} from "../../../../lib/storefront-admin-api";
import { useStorefrontCommand } from "../../storefront-admin-command";
import { useStorefrontEngine } from "../engine-context";

const STARTS: readonly BrandStockStart[] = ["ZERO", "HALF", "ALL"];

/*
 * SEPARAR A MARCA DA OPERACAO: cardapio e estoque proprios, com os pedidos caindo
 * no mesmo lugar.
 *
 * A pergunta mostra os numeros antes (a previa e a mesma leitura que a gravacao
 * usa), porque e uma decisao que nao se desfaz com um clique: o que nasce e copia,
 * nada se apaga, e o caminho de volta e ligar de novo as categorias da operacao.
 * Estoque proprio puxa cardapio proprio: o mesmo produto em duas lojas tem uma
 * ficha so, e nao ha de qual estoque baixar.
 */
export function BrandSeparation({
  brand,
  disabled,
  onDone,
}: {
  brand: StorefrontBrand;
  disabled: boolean;
  onDone: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  // Comando proprio: o erro aparece aqui, junto da pergunta, e nao no topo da aba.
  const command = useStorefrontCommand(engine.token);
  const client = useQueryClient();
  const ownMenu = Boolean(brand.ownMenuAt);
  const ownStock = Boolean(brand.ownStockAt);
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(true);
  const [stock, setStock] = useState(false);
  const [start, setStart] = useState<BrandStockStart>("ZERO");
  const [result, setResult] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: ["brand-separation", brand.id],
    queryFn: () => api.brandSeparation(engine.token as string, brand.id),
    enabled: open && Boolean(engine.token),
    staleTime: 0,
  });

  const data = preview.data;
  const wantsMenu = !ownMenu && (menu || stock);
  const wantsStock = !ownStock && stock;
  // Marca sem categoria nenhuma: o servidor recusa, e a tela diz antes.
  const noMenu =
    !ownMenu &&
    data !== undefined &&
    data.menu.categories === 0 &&
    data.menu.alreadyOwnCategories === 0;

  function toggleMenu(value: boolean) {
    setMenu(value);
    if (!value) setStock(false);
  }
  function toggleStock(value: boolean) {
    setStock(value);
    if (value) setMenu(true);
  }

  async function confirm() {
    const body = {
      ...(wantsMenu ? { menu: true } : {}),
      ...(wantsStock ? { stock: true, stockStart: start } : {}),
    };
    const saved = await command.run(
      `brand:${brand.id}:separate:${JSON.stringify(body)}`,
      (token, options) => api.separateBrand(token, brand.id, body, options),
    );
    if (!saved) return;
    setOpen(false);
    setResult(
      saved.ingredients > 0
        ? t("shell.brand.separation.done", {
            name: brand.name,
            count: saved.products,
            products: saved.products,
            ingredients: saved.ingredients,
          })
        : t("shell.brand.separation.doneMenu", {
            name: brand.name,
            count: saved.products,
          }),
    );
    await Promise.all(
      ["categories", "products", "modifier-groups", "ingredients"].map(
        (queryKey) => client.invalidateQueries({ queryKey: [queryKey] }),
      ),
    );
    await onDone();
  }

  return (
    <div className="sfx-brand__split">
      <div className="sfx-brand__splitline">
        <span>
          {t(
            ownMenu
              ? "shell.brand.separation.menuOwn"
              : "shell.brand.separation.menuShared",
          )}
          {" · "}
          {t(
            ownStock
              ? "shell.brand.separation.stockOwn"
              : "shell.brand.separation.stockShared",
          )}
        </span>
        {ownMenu && ownStock ? null : (
          <button
            type="button"
            className="sfx-btn sfx-btn--ghost"
            aria-expanded={open}
            disabled={disabled}
            onClick={() => {
              setResult(null);
              setOpen((value) => !value);
            }}
          >
            <Split size={15} aria-hidden="true" />
            {t("shell.brand.separation.open")}
          </button>
        )}
      </div>
      {result ? (
        <p className="sfx-brand__splitdone" role="status">
          <span>{result}</span>
        </p>
      ) : null}
      {open ? (
        <div
          className="sfx-confirm sfx-brand__splitask"
          role="group"
          aria-label={t("shell.brand.separation.title", { name: brand.name })}
        >
          <p className="sfx-confirm__question">
            {t("shell.brand.separation.title", { name: brand.name })}
          </p>
          <p className="sfx-brand__splitbody">
            {t("shell.brand.separation.keeps")}
          </p>
          {preview.isError ? (
            <p className="sfx-field__error" role="alert">
              {t("shell.brand.separation.previewFailed")}
            </p>
          ) : !data ? (
            <p className="sfx-brand__splitbody" role="status">
              {t("shell.brand.separation.loading")}
            </p>
          ) : (
            <>
              {ownMenu ? null : (
                <label className="sfx-confirm__opt">
                  <input
                    type="checkbox"
                    checked={menu}
                    onChange={(event) => toggleMenu(event.target.checked)}
                  />
                  <span>
                    {t("shell.brand.separation.menuOption", {
                      categories: data.menu.categories,
                      products: data.menu.products,
                      groups: data.menu.groups,
                    })}
                  </span>
                </label>
              )}
              {ownStock ? null : (
                <label className="sfx-confirm__opt">
                  <input
                    type="checkbox"
                    checked={stock}
                    onChange={(event) => toggleStock(event.target.checked)}
                  />
                  <span>
                    {t("shell.brand.separation.stockOption", {
                      count: data.stock.ingredients.length,
                    })}
                  </span>
                </label>
              )}
              {noMenu ? (
                <p className="sfx-field__error" role="alert">
                  {t("shell.brand.separation.noCategories")}
                </p>
              ) : (
                <small className="sfx-brand__splitbody">
                  {t("shell.brand.separation.others")}
                </small>
              )}
              {wantsStock ? (
                <fieldset className="sfx-brand__splitstart">
                  <legend>{t("shell.brand.separation.startLabel")}</legend>
                  {STARTS.map((option) => (
                    <label key={option}>
                      <input
                        type="radio"
                        name={`sfx-split-start-${brand.id}`}
                        checked={start === option}
                        onChange={() => setStart(option)}
                      />
                      <span>{t(`shell.brand.separation.start${option}`)}</span>
                    </label>
                  ))}
                  {/* Cada escolha diz o que sobra do lado da operacao. */}
                  <small>{t(`shell.brand.separation.start${start}Note`)}</small>
                </fieldset>
              ) : null}
              {wantsMenu && data.menu.partnerLinks > 0 ? (
                <small className="sfx-brand__splitbody">
                  {t("shell.brand.separation.partners")}
                </small>
              ) : null}
              {wantsMenu ? (
                <small className="sfx-brand__splitbody">
                  {t("shell.brand.separation.way")}
                </small>
              ) : null}
            </>
          )}
          {command.error ? (
            <p className="sfx-field__error" role="alert">
              {command.error}
            </p>
          ) : null}
          <div className="sfx-confirm__actions">
            <button
              type="button"
              className="sfx-btn"
              onClick={() => setOpen(false)}
            >
              {t("shell.brand.separation.cancel")}
            </button>
            <button
              type="button"
              className="sfx-btn sfx-btn--primary"
              disabled={
                disabled ||
                command.busy ||
                !data ||
                (!wantsMenu && !wantsStock) ||
                (wantsMenu && noMenu)
              }
              onClick={() => void confirm()}
            >
              {t("shell.brand.separation.confirm")}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
