/**
 * "Vendidos hoje", "Faturou hoje" e "Nos ultimos 7 dias" de um produto
 * (`GET /reports/products`, `report.view`; quem chama so monta com a
 * permissao). Toda a casa, nao a marca da lente: o produto e um so.
 *
 * O relatorio conta a mesa pela conta FECHADA: a linha de baixo diz isso.
 */
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { productSalesOf, shiftDay } from "../../../lib/owner-menu-model";
import { pluralSuffix } from "../../../lib/owner-today-model";
import { menuApi, menuKeys } from "../../api/menu-api";
import { ownerApi, ownerKeys } from "../../owner-api";
import { OwnerIcon } from "../../ui/Icon";
import { Odometer } from "../../ui/Odometer";
import { Skeleton } from "../../ui/States";
import { useBranchDay } from "../../use-branch-day";
import { useOwner } from "../../use-owner";

export function SaleFacts({ productId }: { productId: string }) {
  const { t } = useTranslation();
  const { count, money } = useOwner();
  const day = useBranchDay();
  const from = shiftDay(day, -6);
  const today = useQuery({
    queryKey: ownerKeys.productSales(day, null),
    queryFn: ({ signal }) => ownerApi.productSales(day, null, { signal }),
    staleTime: 30_000,
  });
  const week = useQuery({
    queryKey: menuKeys.sales(from, day),
    queryFn: ({ signal }) => menuApi.sales(from, day, { signal }),
    staleTime: 60_000,
  });

  const retry = (refetch: () => unknown, busy: boolean) => (
    <button
      type="button"
      className="ow-pfacts__retry"
      onClick={() => void refetch()}
      disabled={busy}
      aria-label={t("owner.state.retry")}
    >
      <OwnerIcon name="retry" className={busy ? "ow-icon--spin" : undefined} />
      <span>{t("owner.state.retry")}</span>
    </button>
  );
  const value = (
    query: typeof today,
    show: (sales: ReturnType<typeof productSalesOf>) => ReactNode,
    skeleton: string,
  ) => {
    if (query.data) return show(productSalesOf(query.data, productId));
    if (query.isError) return retry(query.refetch, query.isFetching);
    return <Skeleton width={skeleton} height="1.125rem" />;
  };

  return (
    <section className="ow-psec">
      <dl className="ow-card ow-pfacts" aria-label={t("owner.menu.product.facts.aria")}>
        <div className="ow-pfacts__row">
          <dt>{t("owner.menu.product.facts.today")}</dt>
          <dd>{value(today, (sales) => <Odometer value={count(sales.quantity)} />, "2rem")}</dd>
        </div>
        <div className="ow-pfacts__row">
          <dt>{t("owner.menu.product.facts.revenue")}</dt>
          <dd>{value(today, (sales) => money(sales.revenueCents), "5rem")}</dd>
        </div>
        <div className="ow-pfacts__row">
          <dt>{t("owner.menu.product.facts.week")}</dt>
          <dd>
            {value(
              week,
              (sales) =>
                t(`owner.menu.product.facts.week${pluralSuffix(sales.quantity)}`, { n: count(sales.quantity) }),
              "6rem",
            )}
          </dd>
        </div>
      </dl>
      <p className="ow-pfine">{t("owner.menu.product.facts.note")}</p>
    </section>
  );
}
