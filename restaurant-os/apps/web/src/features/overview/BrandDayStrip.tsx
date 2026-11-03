import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BrandLogo } from "../../components/layout/BrandLogo";
import { api } from "../../lib/api";
import { useBrandLens } from "../../lib/brand-lens";
import { currentBranchDateKey, formatCurrency } from "../../ui/formatters";

/*
 * O dia da marca no Inicio. Sai dos pedidos dela, a mesma conta de "Vendas por
 * marca"; o resto da tela segue sendo a operacao inteira, e a pilula do topo diz
 * isso.
 */
export function BrandDayStrip() {
  const { t } = useTranslation();
  const { activeBrand, canViewReports, token } = useBrandLens();
  const today = currentBranchDateKey(new Date());
  const report = useQuery({
    queryKey: ["report", "brand-day", activeBrand?.id, today],
    queryFn: () =>
      api.reportChannels(token as string, {
        from: today,
        to: today,
        brandId: activeBrand?.id,
      }),
    enabled: Boolean(token && activeBrand && canViewReports),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  if (!activeBrand) return null;
  const totals = report.data?.totals;
  return (
    <section className="ros-brand-day">
      <div>
        <BrandLogo brand={activeBrand} size={36} />
        {t("shell.brand.dayTitle", { name: activeBrand.name })}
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
        </dl>
      ) : null}
    </section>
  );
}
