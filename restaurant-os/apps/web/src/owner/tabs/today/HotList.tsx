/**
 * "Mais pedidos hoje": os tres por QUANTIDADE, com foto, nome inteiro e
 * "N vendidos". Linhas de altura fixa e iguais; carregando ou vazio ocupam a
 * altura das tres linhas.
 *
 * A linha de baixo e sempre honesta sobre o recorte: produto conta pela conta
 * FECHADA, entao com mesa aberta a lista fica atras do total do dia.
 */
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import {
  openTablesPending,
  pluralSuffix,
  queryView,
  topProducts,
} from "../../../lib/owner-today-model";
import { ProductThumb } from "../../ui/Marks";
import { Odometer } from "../../ui/Odometer";
import { Empty, ErrorRetry, Skeleton } from "../../ui/States";
import { useOwner } from "../../use-owner";
import type { TodayData } from "./use-today-data";

const ROWS = 3;
/** Tres linhas de 4,75 rem: a altura do bloco em todo estado. */
const BLOCK_HEIGHT = "14.25rem";

export function HotList({
  channels,
  productSales,
  products,
}: Pick<TodayData, "channels" | "productSales" | "products">) {
  const { t } = useTranslation();
  const { access, count, openProduct } = useOwner();
  // Lista de OUTRA marca ou dia (placeholder): esmaecida ate a nova chegar;
  // se a nova falhar, "Tentar de novo" no lugar, nunca a lista da outra.
  const view = queryView(productSales);
  const report = view.show ? productSales.data : undefined;

  let body;
  if (view.retry) {
    body = (
      <ErrorRetry
        height={BLOCK_HEIGHT}
        busy={productSales.isFetching}
        onRetry={() => void productSales.refetch()}
      />
    );
  } else if (!report) {
    body = (
      <div className="ow-hot" data-ow-equal="hot" aria-hidden="true">
        {Array.from({ length: ROWS }, (_, index) => (
          <div key={index} className="ow-hot-row ow-hot-row--loading">
            <Skeleton width="3rem" height="3rem" />
            <span className="ow-hot-row__lines">
              <Skeleton width="85%" height="0.875rem" />
              <Skeleton width="55%" height="0.875rem" />
            </span>
            <Skeleton width="2.5rem" height="1.75rem" />
          </div>
        ))}
      </div>
    );
  } else {
    const top = topProducts(report, products.data);
    body =
      top.length === 0 ? (
        <Empty icon="dish" height={BLOCK_HEIGHT}>
          {t("owner.today.hot.empty")}
        </Empty>
      ) : (
        <div className="ow-hot" data-ow-equal="hot">
          {top.map((item, index) => {
            const content = (
              <>
                <ProductThumb src={item.imageUrl} size={48} label={t("owner.today.hot.noPhoto")} />
                <span className="ow-hot-row__name">{item.name}</span>
                <span className="ow-hot-row__qty">
                  <b>
                    <Odometer value={count(item.quantity)} />
                  </b>
                  {t(`owner.today.hot.sold${pluralSuffix(item.quantity)}`)}
                </span>
              </>
            );
            const style = { "--ow-i": index } as CSSProperties;
            return access.can.menu ? (
              <button
                key={item.productId}
                type="button"
                className="ow-hot-row"
                style={style}
                onClick={() => openProduct(item.productId)}
              >
                {content}
              </button>
            ) : (
              <div key={item.productId} className="ow-hot-row" style={style}>
                {content}
              </div>
            );
          })}
        </div>
      );
  }

  const tablesPending =
    report && channels.data && !channels.isPlaceholderData
      ? openTablesPending(channels.data, report)
      : false;

  return (
    <section className="ow-section ow-in" aria-labelledby="ow-hot-title">
      <div className="ow-sechead">
        <h2 id="ow-hot-title">{t("owner.today.hot.title")}</h2>
      </div>
      <div
        className={view.stale ? "ow-card ow-hot-card ow-stale" : "ow-card ow-hot-card"}
        aria-busy={view.stale || undefined}
      >
        {body}
      </div>
      <p className="ow-fine" data-ow-message="">
        {tablesPending ? t("owner.today.hot.noteTables") : t("owner.today.hot.note")}
      </p>
    </section>
  );
}
