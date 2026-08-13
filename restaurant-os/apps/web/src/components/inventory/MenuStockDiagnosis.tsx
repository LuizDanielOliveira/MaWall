import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, PackageX, ShieldCheck, Store } from "lucide-react";
import { useState } from "react";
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

const COVERAGE_LABEL: Record<StockCoverage, string> = {
  OUT: "Sem estoque",
  AT_RISK: "Acabando",
  UNTRACKED: "Sem ficha técnica",
  OK: "Com lastro",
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
}: {
  token: string | null;
  /** `product.view` + `inventory.view`: a resposta cruza os dois lados. */
  canView: boolean;
  onOpenProduct?: (productId: string) => void;
}) {
  const [filter, setFilter] = useState<"ATTENTION" | "ALL">("ATTENTION");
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
        <strong>Sem permissão</strong>
        <span>
          Este diagnóstico cruza cardápio e estoque, e exige as duas permissões.
        </span>
      </section>
    );
  }

  if (query.isLoading) {
    return (
      <section className="msd msd--state" role="status">
        Cruzando cardápio, ficha técnica e estoque…
      </section>
    );
  }

  if (query.isError) {
    return (
      <section className="msd msd--state">
        <strong>Não consegui montar o diagnóstico</strong>
        <button className="msd__retry" onClick={() => void query.refetch()}>
          Tentar de novo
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

  return (
    <section className="msd">
      <header className="msd__head">
        <div>
          <span>Estoque e cardápio</span>
          <h2>O que não pode ser vendido hoje</h2>
        </div>
        <div className="msd__filter" role="group" aria-label="Filtrar produtos">
          <button
            className={filter === "ATTENTION" ? "is-on" : ""}
            onClick={() => setFilter("ATTENTION")}
          >
            Precisa de atenção
          </button>
          <button
            className={filter === "ALL" ? "is-on" : ""}
            onClick={() => setFilter("ALL")}
          >
            Todos ({summary.products})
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
          <span>publicados em canal sem lastro</span>
        </article>
        <article className={summary.out > 0 ? "is-critical" : ""}>
          <PackageX size={16} />
          <strong>{summary.out}</strong>
          <span>sem estoque</span>
        </article>
        <article className={summary.untracked > 0 ? "is-warning" : ""}>
          <AlertTriangle size={16} />
          <strong>{summary.untracked}</strong>
          <span>vendem sem baixar estoque</span>
        </article>
        <article className={summary.atRisk > 0 ? "is-warning" : ""}>
          <AlertTriangle size={16} />
          <strong>{summary.atRisk}</strong>
          <span>acabando</span>
        </article>
      </div>

      {allClear ? (
        <div className="msd__clear">
          <ShieldCheck size={20} />
          <span>
            <strong>Nada exige ação agora.</strong>
            Todo produto ativo tem ficha técnica e insumo acima do mínimo.
          </span>
        </div>
      ) : (
        <ul className="msd__products">
          {products.map((product) => (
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
                  {COVERAGE_LABEL[product.coverage]}
                </span>
                {product.channels.map((channel) => (
                  <span key={channel} className="msd__channel">
                    {channel}
                  </span>
                ))}
                {/* Já pausado aqui: informação que muda a decisão, porque o
                    produto não está mais sendo vendido no salão. */}
                {!product.isAvailable ? (
                  <span className="msd__paused">pausado</span>
                ) : null}
              </div>

              {product.coverage === "UNTRACKED" ? (
                <div className="msd__untracked">
                  <p className="msd__why">
                    Sem ficha técnica: cada venda deixa o estoque intacto, então
                    o saldo dos insumos não reflete o que saiu.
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
                    Cadastrar ficha
                  </button>
                </div>
              ) : product.limitingIngredients.length > 0 ? (
                <ul className="msd__limiting">
                  {product.limitingIngredients.map((ingredient) => (
                    <li key={ingredient.ingredientId}>
                      {ingredient.name}
                      <em>
                        {quantity(ingredient.currentStock, ingredient.unit)} ·
                        mín {quantity(ingredient.minimumStock, ingredient.unit)}
                      </em>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      {data.ingredients.length > 0 ? (
        <section className="msd__ingredients">
          <h3>Comprar isto destrava mais venda</h3>
          <ul>
            {data.ingredients.map((ingredient) => (
              <li key={ingredient.ingredientId}>
                <div>
                  <strong>{ingredient.name}</strong>
                  <em>
                    {quantity(ingredient.currentStock, ingredient.unit)} · mín{" "}
                    {quantity(ingredient.minimumStock, ingredient.unit)}
                  </em>
                </div>
                <p>
                  {ingredient.supports.length === 0
                    ? "Nenhum produto do cardápio depende dele."
                    : `Sustenta ${ingredient.supports.length} produto${
                        ingredient.supports.length === 1 ? "" : "s"
                      }: ${ingredient.supports
                        .map(
                          (item) =>
                            item.name +
                            (item.publishedOn.length > 0
                              ? ` (${item.publishedOn.join(", ")})`
                              : ""),
                        )
                        .join(", ")}`}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {guiding ? (
        <GuidedRecipeDialog
          token={token}
          product={guiding}
          onClose={() => setGuiding(null)}
        />
      ) : null}
    </section>
  );
}
