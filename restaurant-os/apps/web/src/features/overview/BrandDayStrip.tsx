import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BrandLogo } from "../../components/layout/BrandLogo";
import { api } from "../../lib/api";
import { MAIN_STORE_ID, useBrandLens } from "../../lib/brand-lens";
import {
  branchDateKey,
  currentBranchDateKey,
  formatCurrency,
} from "../../ui/formatters";

const ONE_DAY_MS = 86_400_000;

/*
 * O dia da marca no Inicio. Sai dos pedidos dela, a mesma conta de "Vendas por
 * marca"; o resto da tela segue sendo a operacao inteira, e a pilula do topo diz
 * isso.
 *
 * "Hoje" e o CALENDARIO da filial, e o caixa ao lado e o TURNO: depois da meia-noite
 * os dois discordam de proposito (zero pedidos hoje, seis contas fechadas no caixa
 * aberto ontem), e o zero sozinho parecia defeito. Por isso, com o dia zerado, a
 * linha de ontem aparece embaixo.
 */
export function BrandDayStrip() {
  const { t } = useTranslation();
  const { activeBrand, brands, canViewReports, selectBrand, token } =
    useBrandLens();
  const now = Date.now();
  const today = currentBranchDateKey(new Date(now));
  const yesterday = branchDateKey(now - ONE_DAY_MS);
  const brandId = activeBrand?.id;
  const report = useQuery({
    queryKey: ["report", "brand-day", brandId, today],
    queryFn: () =>
      api.reportChannels(token as string, {
        from: today,
        to: today,
        brandId,
      }),
    enabled: Boolean(token && canViewReports),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const totals = report.data?.totals;
  const before = useQuery({
    queryKey: ["report", "brand-day", brandId, yesterday],
    queryFn: () =>
      api.reportChannels(token as string, {
        from: yesterday,
        to: yesterday,
        brandId,
      }),
    enabled: Boolean(token && canViewReports && totals && totals.orders === 0),
    staleTime: 5 * 60_000,
  });
  const beforeTotals = before.data?.totals;
  if (!activeBrand) {
    const sold = new Map(
      (report.data?.byBrand ?? []).map((row) => [row.brandId, row]),
    );
    if (report.data?.withoutBrand) {
      sold.set(MAIN_STORE_ID, {
        brandId: MAIN_STORE_ID,
        name: "",
        ...report.data.withoutBrand,
      });
    }
    return (
      <section className="ros-brand-day">
        <div>{t("shell.brand.enterOne")}</div>
        <ul>
          {brands.map((brand) => {
            const row = sold.get(brand.id);
            return (
              <li key={brand.id}>
                <button type="button" onClick={() => selectBrand(brand.id)}>
                  <BrandLogo brand={brand} size={32} />
                  <span>
                    {brand.name}
                    {report.data ? (
                      <small>
                        {row?.orders
                          ? t("shell.brand.dayLine", {
                              count: row.orders,
                              sales: formatCurrency(row.totalCents),
                            })
                          : t("shell.brand.dayNone")}
                      </small>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }
  return (
    <section className="ros-brand-day">
      <div>
        <BrandLogo brand={activeBrand} size={36} />
        <span>
          {t("shell.brand.dayTitle", { name: activeBrand.name })}
          {activeBrand.id === MAIN_STORE_ID ? (
            <small>{t("shell.brand.mainIncludes")}</small>
          ) : null}
          {totals?.orders === 0 && beforeTotals?.orders ? (
            <small>
              {t("shell.brand.dayYesterday", {
                line: t("shell.brand.dayLine", {
                  count: beforeTotals.orders,
                  sales: formatCurrency(beforeTotals.revenueCents),
                }),
              })}
            </small>
          ) : null}
        </span>
      </div>
      {totals ? (
        <dl>
          <div>
            <dt>{t("shell.brand.dayOrders")}</dt>
            <dd>{totals.orders}</dd>
          </div>
          <div>
            <dt>{t("shell.brand.daySales")}</dt>
            <dd>{formatCurrency(totals.revenueCents)}</dd>
          </div>
          <div>
            <dt>{t("shell.brand.dayTicket")}</dt>
            <dd>
              {formatCurrency(
                totals.orders
                  ? Math.round(totals.revenueCents / totals.orders)
                  : 0,
              )}
            </dd>
          </div>
        </dl>
      ) : null}
    </section>
  );
}
