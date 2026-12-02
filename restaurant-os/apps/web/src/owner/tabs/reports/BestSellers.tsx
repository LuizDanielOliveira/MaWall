/**
 * "Mais vendidos" do periodo: os cinco por QUANTIDADE, com foto, nome inteiro,
 * quanto faturou e "N vendidos". O mesmo desenho do "Mais pedidos" da aba Hoje
 * (linhas iguais, foto de 48 px); tocar abre o produto quando a pessoa ve o
 * cardapio. Carregando mostra cinco linhas de esqueleto; vazio e erro, um
 * bloco baixo com a frase a vista.
 *
 * A linha de baixo e honesta sobre o recorte: produto conta pela conta
 * FECHADA, entao mesa aberta ainda nao entrou.
 */
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { bestSellers, type OwnerBlockView } from "../../../lib/owner-reports-model";
import { pluralSuffix } from "../../../lib/owner-today-model";
import { ProductThumb } from "../../ui/Marks";
import { Odometer } from "../../ui/Odometer";
import { Empty, ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { ReportsData } from "./use-reports-data";

const ROWS = 5;
/*
 * Carregando: as cinco linhas de esqueleto. Vazio e erro: um bloco mais baixo
 * (11 rem), com a frase e o icone A VISTA logo abaixo do titulo. Com a altura
 * das cinco linhas o texto ficava centrado abaixo da dobra e o cartao parecia
 * em branco (foto 390-escuro-5-hoje de 21/11).
 */
const STATE_HEIGHT = "11rem";

export function BestSellers({
  products,
  catalog,
  view,
}: Pick<ReportsData, "products" | "catalog"> & { view: OwnerBlockView }) {
  const { t } = useTranslation();
  const { access, count, money, openProduct } = useOwner();
  // `updating`: a lista do periodo anterior, apagada, ate a nova chegar.
  // `error`: a leitura nova falhou; a lista antiga nao fica como se fosse esta.
  const report = view === "ready" || view === "updating" ? products.data : undefined;
  const updating = view === "updating";

  let body;
  if (view === "error") {
    body = (
      <ErrorRetry
        height={STATE_HEIGHT}
        busy={products.isFetching}
        onRetry={() => void products.refetch()}
      />
    );
  } else if (!report || (updating && bestSellers(report, catalog.data, ROWS).length === 0)) {
    // Carregando, ou atualizando a partir de um periodo sem venda: o vazio
    // antigo nao e o deste periodo.
    body = (
      <div className="ow-rp-best" data-ow-equal="rp-best" aria-hidden="true">
        {Array.from({ length: ROWS }, (_, index) => (
          <div key={index} className="ow-rp-best__row ow-rp-best__row--loading">
            <Skeleton width="3rem" height="3rem" />
            <span className="ow-rp-best__lines">
              <Skeleton width="85%" height="0.875rem" />
              <Skeleton width="40%" height="0.875rem" />
            </span>
            <Skeleton width="2.5rem" height="1.75rem" />
          </div>
        ))}
      </div>
    );
  } else {
    const top = bestSellers(report, catalog.data, ROWS);
    body =
      top.length === 0 ? (
        <Empty icon="dish" height={STATE_HEIGHT}>
          {t("owner.reports.best.empty")}
        </Empty>
      ) : (
        <div
          className={updating ? "ow-rp-best ow-rp-stale" : "ow-rp-best"}
          data-ow-equal="rp-best"
          aria-busy={updating || undefined}
        >
          {top.map((item, index) => {
            const content = (
              <>
                <ProductThumb src={item.imageUrl} size={48} label={t("owner.reports.best.noPhoto")} />
                <span className="ow-rp-best__text">
                  <span className="ow-rp-best__name">{item.name}</span>
                  <span className="ow-rp-best__money">{money(item.revenueCents)}</span>
                </span>
                <span className="ow-rp-best__qty">
                  <b>
                    <Odometer value={count(item.quantity)} />
                  </b>
                  {t(`owner.reports.best.sold${pluralSuffix(item.quantity)}`)}
                </span>
              </>
            );
            const style = { "--ow-i": index } as CSSProperties;
            return access.can.menu ? (
              <button
                key={item.productId}
                type="button"
                className="ow-rp-best__row"
                style={style}
                onClick={() => openProduct(item.productId)}
              >
                {content}
              </button>
            ) : (
              <div key={item.productId} className="ow-rp-best__row" style={style}>
                {content}
              </div>
            );
          })}
        </div>
      );
  }

  return (
    <section className="ow-rp-section ow-in" aria-labelledby="ow-rp-best-title">
      <div className="ow-rp-sechead">
        <h2 id="ow-rp-best-title">{t("owner.reports.best.title")}</h2>
      </div>
      <div className="ow-card ow-rp-best-card">{body}</div>
      <p className="ow-rp-fine" data-ow-message="">
        {t("owner.reports.best.note")}
      </p>
    </section>
  );
}
