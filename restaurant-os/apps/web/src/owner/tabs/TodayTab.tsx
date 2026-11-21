/**
 * ABA HOJE do app do dono (ondas F1 e F5), de cima para baixo como no prototipo:
 * o dia ao vivo, o que precisa de voce, tres numeros, os mais pedidos e onde
 * vendeu. Cada bloco so existe com a permissao dele (`todayLayout`), e cada
 * leitura carrega, falha e volta sozinha, sem derrubar as outras.
 *
 * A comparacao com a semana passada e a curva do dia (F5) leem
 * `/reports/sales-pace`; servidor antigo (404) mostra o estado quieto no mesmo
 * lugar e com a mesma altura. O numero grande segue vindo de `channels`.
 */
import "../today.css";
import { useTranslation } from "react-i18next";
import {
  activeOrdersCount,
  averageTicketCents,
  todayLayout,
} from "../../lib/owner-today-model";
import { SmallMoney } from "../ui/Money";
import { Odometer } from "../ui/Odometer";
import { Skeleton } from "../ui/States";
import { StatRow, type StatItem } from "../ui/StatRow";
import { useOwner } from "../use-owner";
import { HotList } from "./today/HotList";
import { NeedCard } from "./today/NeedCard";
import { TodayHero } from "./today/TodayHero";
import { useTodayData } from "./today/use-today-data";
import { WhereSold } from "./today/WhereSold";

const VALUE_SKELETON = <Skeleton width="3.5rem" height="1.5rem" />;

export function TodayTab() {
  const { t } = useTranslation();
  const { access, count } = useOwner();
  const data = useTodayData();
  const layout = todayLayout(access.can);
  const report = data.channels.data;
  const salesFailed = data.channels.isError && !report;
  const summary = data.summary.data;
  const summaryFailed = data.summary.isError && !summary;

  const dash = (label: string) => (
    <>
      <span aria-hidden="true">—</span>
      <span className="ow-sr">{label}</span>
    </>
  );
  const retrySales = () => void data.channels.refetch();
  const retryLabel = (label: string) => `${label}. ${t("owner.state.retry")}`;

  const cells: StatItem[] = layout.cells.map((cell) => {
    if (cell === "orders") {
      return {
        key: cell,
        label: t("owner.today.cells.orders"),
        onRetry: salesFailed ? retrySales : undefined,
        retryLabel: retryLabel(t("owner.today.cells.orders")),
        value: report ? <Odometer value={count(report.totals.orders)} /> : VALUE_SKELETON,
      };
    }
    if (cell === "ticket") {
      const ticket = report ? averageTicketCents(report) : null;
      return {
        key: cell,
        label: t("owner.today.cells.ticket"),
        muted: report !== undefined && ticket === null,
        onRetry: salesFailed ? retrySales : undefined,
        retryLabel: retryLabel(t("owner.today.cells.ticket")),
        value: report
          ? ticket === null
            ? dash(t("owner.today.cells.none"))
            : <SmallMoney cents={ticket} />
          : VALUE_SKELETON,
      };
    }
    return {
      key: cell,
      label: t("owner.today.cells.live"),
      onRetry: summaryFailed ? () => void data.summary.refetch() : undefined,
      retryLabel: retryLabel(t("owner.today.cells.live")),
      value: summary ? <Odometer value={count(activeOrdersCount(summary))} /> : VALUE_SKELETON,
    };
  });

  return (
    <div className="ow-today">
      {layout.hero ? <TodayHero channels={data.channels} pace={data.pace} /> : null}
      {layout.need ? <NeedCard alerts={data.alerts} /> : null}
      <StatRow label={t("owner.today.cells.aria")} items={cells} className="ow-in" />
      {layout.hot ? (
        <HotList
          channels={data.channels}
          productSales={data.productSales}
          products={data.products}
        />
      ) : null}
      {layout.where ? <WhereSold channels={data.channels} pace={data.pace} /> : null}
    </div>
  );
}
