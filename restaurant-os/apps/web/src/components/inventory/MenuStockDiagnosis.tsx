import { DialogPresence } from "../../ui/dialog-presence";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  PackageX,
  ShieldCheck,
  Store,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type MenuStockDiagnosis as Diagnosis,
  type StockCoverage,
} from "../../lib/api";
import { formatQuantity } from "../../ui/formatters";
import { GuidedRecipeDialog } from "./GuidedRecipeDialog";
import "./menu-stock-diagnosis.css";

/**
 * Diagnóstico cardápio × estoque.
 *
 * Existe porque as três perguntas que ela responde só servem juntas: saber que
 * um insumo acabou não diz o que parou de sair, e saber que um produto não tem
 * ficha técnica não diz se ele está exposto num marketplace.
 *
 * A ordem da tela é a ordem do prejuízo: publicado sem lastro primeiro, porque
 * ali o cliente já pagou antes de alguém descobrir que acabou.
 */

const COVERAGE_TONE: Record<StockCoverage, string> = {
  OUT: "is-out",
  AT_RISK: "is-risk",
  UNTRACKED: "is-untracked",
  OK: "is-ok",
};

const COVERAGE_LABEL_KEY: Record<StockCoverage, string> = {
  OUT: "inventory.stockDiagnosis.coverage.out",
  AT_RISK: "inventory.stockDiagnosis.coverage.atRisk",
  UNTRACKED: "inventory.stockDiagnosis.coverage.untracked",
  OK: "inventory.stockDiagnosis.coverage.ok",
};

function quantity(value: number, unit: string) {
  // Sem arredondar para inteiro: 0,4 kg de insumo virando "0" diria que acabou
  // quando ainda dá para produzir.
  return `${formatQuantity(value)} ${unit}`;
}

export function MenuStockDiagnosis({
  token,
  canView,
  onOpenProduct,
  onBuyIngredient,
}: {
  token: string | null;
  /** `product.view` + `inventory.view`: a resposta cruza os dois lados. */
  canView: boolean;
  onOpenProduct?: (productId: string) => void;
  onBuyIngredient?: (ingredientId: string) => void;
}) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<"ATTENTION" | "ALL">("ATTENTION");
  const [productPage, setProductPage] = useState(1);
  const [buyPage, setBuyPage] = useState(1);
  const [guiding, setGuiding] = useState<{
    productId: string;
    name: string;
    channels: string[];
  } | null>(null);

  const query = useQuery({
    queryKey: ["menu-stock-diagnosis"],
    queryFn: () => api.menuStockDiagnosis(token as string),
    enabled: Boolean(token) && canView,
  });

  if (!canView) {
    return (
      <section className="msd msd--state">
        <strong>{t("inventory.stockDiagnosis.noPermission")}</strong>
        <span>{t("inventory.stockDiagnosis.noPermissionBody")}</span>
      </section>
    );
  }

  if (query.isLoading) {
    return (
      <section className="msd msd--state" role="status">
        {t("inventory.stockDiagnosis.loading")}
      </section>
    );
  }

  if (query.isError) {
    return (
      <section className="msd msd--state">
        <strong>{t("inventory.stockDiagnosis.loadFailed")}</strong>
        <button className="msd__retry" onClick={() => void query.refetch()}>
          {t("inventory.stockDiagnosis.retry")}
        </button>
      </section>
    );
  }

  const data = query.data as Diagnosis;
  const { summary } = data;

  // "Atenção" é o padrão: numa casa com cardápio grande, a lista completa
  // esconde os poucos casos que exigem ação hoje.
  const products =
    filter === "ALL"
      ? data.products
      : data.products.filter((product) => product.coverage !== "OK");

  const allClear = summary.products > 0 && products.length === 0;
  const perPage = window.matchMedia?.("(max-height: 740px)").matches ? 3 : 5;
  const productPages = Math.max(1, Math.ceil(products.length / perPage));
  const productCurrent = Math.min(productPage, productPages);
  const buyPerPage = perPage === 3 ? 3 : 4;
  const buyPages = Math.max(1, Math.ceil(data.ingredients.length / buyPerPage));
  const buyCurrent = Math.min(buyPage, buyPages);

  return (
    <section className="msd inv2-wide">
      <header className="msd__head">
        <div>
          <span>{t("inventory.stockDiagnosis.kicker")}</span>
          <h2>{t("inventory.stockDiagnosis.title")}</h2>
        </div>
        <div
          className="msd__filter"
          role="group"
          aria-label={t("inventory.stockDiagnosis.filterAria")}
        >
          <button
            className={filter === "ATTENTION" ? "is-on" : ""}
            onClick={() => {
              setFilter("ATTENTION");
              setProductPage(1);
            }}
          >
            {t("inventory.stockDiagnosis.attention")}
          </button>
          <button
            className={filter === "ALL" ? "is-on" : ""}
            onClick={() => {
              setFilter("ALL");
              setProductPage(1);
            }}
          >
            {t("inventory.stockDiagnosis.all", { count: summary.products })}
          </button>
        </div>
      </header>

      <div className="msd__kpis">
        {/* Primeiro e destacado: é o único caso em que o cliente já pagou. */}
        <article
          className={summary.publishedWithoutStock > 0 ? "is-critical" : ""}
        >
          <Store size={16} />
          <strong>{summary.publishedWithoutStock}</strong>
          <span>{t("inventory.stockDiagnosis.kpiPublishedWithoutStock")}</span>
        </article>
        <article className={summary.out > 0 ? "is-critical" : ""}>
          <PackageX size={16} />
          <strong>{summary.out}</strong>
          <span>{t("inventory.stockDiagnosis.kpiOut")}</span>
        </article>
        <article className={summary.untracked > 0 ? "is-warning" : ""}>
          <AlertTriangle size={16} />
          <strong>{summary.untracked}</strong>
          <span>{t("inventory.stockDiagnosis.kpiUntracked")}</span>
        </article>
        <article className={summary.atRisk > 0 ? "is-warning" : ""}>
          <AlertTriangle size={16} />
          <strong>{summary.atRisk}</strong>
          <span>{t("inventory.stockDiagnosis.kpiAtRisk")}</span>
        </article>
      </div>

      {allClear ? (
        <div className="msd__clear">
          <ShieldCheck size={20} />
          <span>
            <strong>{t("inventory.stockDiagnosis.allClearTitle")}</strong>
            {t("inventory.stockDiagnosis.allClearBody")}
          </span>
        </div>
      ) : (
        <div className="msd__body">
        <div className="msd__column">
        <ul
          className="msd__products"
          style={{ gridTemplateRows: `repeat(${perPage}, minmax(0, 1fr))` }}
        >
          {products.slice((productCurrent - 1) * perPage, productCurrent * perPage).map((product) => (
            <li
              key={product.productId}
              className={COVERAGE_TONE[product.coverage]}
            >
              <div className="msd__product-head">
                <button
                  className="msd__product-name"
                  onClick={() => onOpenProduct?.(product.productId)}
                  disabled={!onOpenProduct}
                >
                  {product.name}
                </button>
                <span className="msd__badge">
                  {t(COVERAGE_LABEL_KEY[product.coverage])}
                </span>
                {product.channels.map((channel) => (
                  <span key={channel} className="msd__channel">
                    {channel}
                  </span>
                ))}
                {/* Já pausado aqui: informação que muda a decisão, porque o
                    produto não está mais sendo vendido no salão. */}
                {!product.isAvailable ? (
                  <span className="msd__paused">
                    {t("inventory.stockDiagnosis.paused")}
                  </span>
                ) : null}
              </div>

              {product.coverage === "UNTRACKED" ? (
                <div className="msd__untracked">
                  <p className="msd__why">
                    {t("inventory.stockDiagnosis.untrackedWhy")}
                  </p>
                  {/* A ação fica ao lado do diagnóstico de propósito: mandar o
                      operador procurar o produto noutra tela é o que faz a
                      pendência sobreviver ao relatório. */}
                  <button
                    className="msd__fix"
                    onClick={() =>
                      setGuiding({
                        productId: product.productId,
                        name: product.name,
                        channels: product.channels,
                      })
                    }
                  >
                    {t("inventory.stockDiagnosis.registerRecipe")}
                  </button>
                </div>
              ) : product.limitingIngredients.length > 0 ? (
                <ul className="msd__limiting">
                  {product.limitingIngredients.map((ingredient) => (
                    <li key={ingredient.ingredientId}>
                      {ingredient.name}
                      <em>
                        {quantity(ingredient.currentStock, ingredient.unit)} ·{" "}
                        {t("inventory.stockDiagnosis.min")}{" "}
                        {quantity(ingredient.minimumStock, ingredient.unit)}
                      </em>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
        <MsdPager page={productCurrent} pages={productPages} onPage={setProductPage} />
        </div>
        {data.ingredients.length > 0 ? (
          <section className="msd__ingredients">
            <h3>{t("inventory.stockDiagnosis.buyUnlocks")}</h3>
            <ul>
              {data.ingredients
                .slice((buyCurrent - 1) * buyPerPage, buyCurrent * buyPerPage)
                .map((ingredient) => (
                  <li key={ingredient.ingredientId}>
                    <div>
                      <strong>{ingredient.name}</strong>
                      <em>
                        {quantity(ingredient.currentStock, ingredient.unit)} ·{" "}
                        {t("inventory.stockDiagnosis.min")}{" "}
                        {quantity(ingredient.minimumStock, ingredient.unit)}
                      </em>
                    </div>
                    <p>
                      {ingredient.supports.length === 0
                        ? t("inventory.stockDiagnosis.noDependents")
                        : t("inventory.stockDiagnosis.supports", {
                            count: ingredient.supports.length,
                            list: ingredient.supports
                              .map(
                                (item) =>
                                  item.name +
                                  (item.publishedOn.length > 0
                                    ? ` (${item.publishedOn.join(", ")})`
                                    : ""),
                              )
                              .join(", "),
                          })}
                    </p>
                    {onBuyIngredient && (
                      <button
                        type="button"
                        className="msd__fix"
                        onClick={() => onBuyIngredient(ingredient.ingredientId)}
                      >
                        {t("inventory.center.ops.buy")}
                      </button>
                    )}
                  </li>
                ))}
            </ul>
            <MsdPager page={buyCurrent} pages={buyPages} onPage={setBuyPage} />
          </section>
        ) : null}
        </div>
      )}

      <DialogPresence>{guiding ? (
        <GuidedRecipeDialog
          token={token}
          product={guiding}
          onClose={() => setGuiding(null)}
        />
      ) : null}</DialogPresence>
    </section>
  );
}

function MsdPager({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (pages <= 1) return null;
  return (
    <div className="inv2-pager">
      <button
        type="button"
        aria-label={t("inventory.workspace.previous")}
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft size={16} />
      </button>
      <span>{t("inventory.workspace.page", { page, pages })}</span>
      <button
        type="button"
        aria-label={t("inventory.workspace.next")}
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}
