/**
 * ABA RELATORIOS do app do dono (onda F5), de cima para baixo como no
 * prototipo aprovado: o periodo (Hoje / 7 dias / 30 dias), quanto vendeu com a
 * comparacao, as barras do periodo com o traco do anterior, os numeros, os mais
 * vendidos, as formas de pagamento e a cozinha.
 *
 * Cada bloco tem a PROPRIA leitura e o proprio estado (carregando na altura
 * final, erro com "Tentar de novo", vazio honesto): um que falha nao derruba os
 * outros. A lente de marca do topo vale para vendas, pedidos, margem e mais
 * vendidos; pagamento e preparo sao da casa inteira (o servidor nao separa por
 * marca) e a tela diz isso.
 *
 * Sem `report.view` a aba nem existe (o shell nao a mostra).
 */
import "../reports.css";
import { useTranslation } from "react-i18next";
import {
  lateTickets,
  marginPercent,
  periodTicketCents,
  prepMinutes,
  type OwnerReportPeriod,
} from "../../lib/owner-reports-model";
import { SmallMoney } from "../ui/Money";
import { Odometer } from "../ui/Odometer";
import { Segmented } from "../ui/Segmented";
import { Skeleton } from "../ui/States";
import { StatRow, type StatItem } from "../ui/StatRow";
import { useOwner } from "../use-owner";
import { BestSellers } from "./reports/BestSellers";
import { Payments } from "./reports/Payments";
import { PeriodChart } from "./reports/PeriodChart";
import { PeriodHero } from "./reports/PeriodHero";
import { useReportPeriod, useReportsData } from "./reports/use-reports-data";

const VALUE_SKELETON = <Skeleton width="3.5rem" height="1.5rem" />;

export function ReportsTab() {
  const { t } = useTranslation();
  const { count, lens, region } = useOwner();
  const [period, setPeriod] = useReportPeriod();
  const data = useReportsData(period);
  // So o dado DESTA leitura vira numero (`blockView`): na troca de periodo ou
  // de marca a celula pulsa (atualizando) ate o novo chegar; se a leitura nova
  // falha, vira "Tentar de novo". Nunca o numero do periodo anterior.
  const report = data.views.channels === "ready" ? data.channels.data : undefined;
  const salesFailed = data.views.channels === "error";
  const production = data.views.production === "ready" ? data.production.data : undefined;
  const productionFailed = data.views.production === "error";
  const percent = new Intl.NumberFormat(region.locale, { style: "percent" });

  const dash = (label: string) => (
    <>
      <span aria-hidden="true">—</span>
      <span className="ow-sr">{label}</span>
    </>
  );
  const retryLabel = (label: string) => `${label}. ${t("owner.state.retry")}`;
  const retrySales = () => void data.channels.refetch();
  const retryProduction = () => void data.production.refetch();

  const ticket = report ? periodTicketCents(report) : null;
  const sales: StatItem[] = [
    {
      key: "orders",
      label: t("owner.reports.cells.orders"),
      onRetry: salesFailed ? retrySales : undefined,
      retryLabel: retryLabel(t("owner.reports.cells.orders")),
      value: report ? <Odometer value={count(report.totals.orders)} /> : VALUE_SKELETON,
    },
    {
      key: "ticket",
      label: t("owner.reports.cells.ticket"),
      muted: report !== undefined && ticket === null,
      onRetry: salesFailed ? retrySales : undefined,
      retryLabel: retryLabel(t("owner.reports.cells.ticket")),
      value: report
        ? ticket === null
          ? dash(t("owner.reports.cells.none"))
          : <SmallMoney cents={ticket} />
        : VALUE_SKELETON,
    },
    {
      key: "cancelled",
      label: t("owner.reports.cells.cancelled"),
      onRetry: salesFailed ? retrySales : undefined,
      retryLabel: retryLabel(t("owner.reports.cells.cancelled")),
      value: report ? <Odometer value={count(report.totals.cancelledOrders)} /> : VALUE_SKELETON,
    },
  ];

  const margin = report ? marginPercent(report) : null;
  const prep = production ? prepMinutes(production) : null;
  const late = production ? lateTickets(production) : null;
  const kitchen: StatItem[] = [
    {
      key: "margin",
      label: t("owner.reports.kitchen.margin"),
      muted: report !== undefined && margin === null,
      onRetry: salesFailed ? retrySales : undefined,
      retryLabel: retryLabel(t("owner.reports.kitchen.margin")),
      value: report
        ? margin === null
          ? dash(t("owner.reports.kitchen.noMargin"))
          : <Odometer value={percent.format(margin / 100)} />
        : VALUE_SKELETON,
    },
    {
      key: "prep",
      label: t("owner.reports.kitchen.prep"),
      muted: production !== undefined && prep === null,
      onRetry: productionFailed ? retryProduction : undefined,
      retryLabel: retryLabel(t("owner.reports.kitchen.prep")),
      value: production
        ? prep === null
          ? dash(t("owner.reports.kitchen.noPrep"))
          : (
            <>
              <Odometer value={count(prep)} silent />
              <small className="ow-rp-unit" aria-hidden="true">
                {t("owner.reports.kitchen.minutesUnit")}
              </small>
              <span className="ow-sr">{t("owner.reports.kitchen.minutes", { n: count(prep) })}</span>
            </>
          )
        : VALUE_SKELETON,
    },
  ];
  // Servidor anterior ao campo: a celula de atrasados nao aparece (nada de zero inventado).
  if (late !== null || !production) {
    kitchen.push({
      key: "late",
      label: t("owner.reports.kitchen.late"),
      onRetry: productionFailed ? retryProduction : undefined,
      retryLabel: retryLabel(t("owner.reports.kitchen.late")),
      value: late !== null ? <Odometer value={count(late)} /> : VALUE_SKELETON,
    });
  }

  return (
    <div className="ow-rp">
      <Segmented<OwnerReportPeriod>
        label={t("owner.reports.period.aria")}
        value={period}
        onChange={setPeriod}
        className="ow-in"
        options={[
          { value: "today", label: t("owner.reports.period.today") },
          { value: "7d", label: t("owner.reports.period.week") },
          { value: "30d", label: t("owner.reports.period.month") },
        ]}
      />
      <PeriodHero period={period} pace={data.pace} channels={data.channels} views={data.views} />
      <PeriodChart pace={data.pace} view={data.views.pace} />
      <StatRow label={t("owner.reports.cells.aria")} items={sales} className="ow-in" />
      <BestSellers products={data.products} catalog={data.catalog} view={data.views.products} />
      <Payments payments={data.payments} view={data.views.payments} />
      <section className="ow-rp-section ow-in" aria-labelledby="ow-rp-kitchen-title">
        <div className="ow-rp-sechead">
          <h2 id="ow-rp-kitchen-title">{t("owner.reports.kitchen.title")}</h2>
        </div>
        <StatRow label={t("owner.reports.kitchen.aria")} items={kitchen} />
        {lens.brandId !== null ? (
          <p className="ow-rp-fine" data-ow-message="" data-ow-house="">
            {t("owner.reports.kitchen.house")}
          </p>
        ) : null}
      </section>
    </div>
  );
}
